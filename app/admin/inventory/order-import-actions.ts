"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { getAdminSession } from "@/lib/admin/guard"
import { INVOICE_MAX_BYTES } from "@/lib/inventory/invoices"
import type { ProductUnit } from "@/lib/inventory/order-import"
import { createQuickProduct, quickAddFields, type QuickAddedProduct } from "@/lib/inventory/quick-add-product"

type Result = { ok: boolean; error?: string; id?: string }
type UploadResult = Result & { path?: string; token?: string }

const UNAUTHORIZED: Result = { ok: false, error: "You do not have permission to do that, or your session expired." }
const uuid = z.string().uuid()
const EDITABLE = ["needs_review", "failed"]

function invalid(parsed: { error: z.ZodError }): Result {
  return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input." }
}

function revalidate() {
  revalidatePath("/admin/inventory", "layout")
}

const optionalText = (max: number, message: string) =>
  z
    .string()
    .trim()
    .max(max, message)
    .nullable()
    .transform((v) => v || null)

// --- Upload ----------------------------------------------------------------

export async function startOrderImport(input: unknown): Promise<UploadResult> {
  const parsed = z
    .object({
      vendorId: uuid,
      locationId: z.number().int().positive(),
      fileName: z.string().trim().min(1).max(200),
      fileSize: z.number().int().positive().max(INVOICE_MAX_BYTES, "Orders must be 20 MB or smaller."),
    })
    .safeParse(input)
  if (!parsed.success) return invalid(parsed)
  if (!/\.pdf$/i.test(parsed.data.fileName)) return { ok: false, error: "Upload a PDF file." }

  const session = await getAdminSession("orders.manage")
  if (!session) return UNAUTHORIZED
  const { supabase, email } = session

  const [{ data: vendor }, { data: location }] = await Promise.all([
    supabase.from("vendors").select("id").eq("id", parsed.data.vendorId).maybeSingle(),
    supabase.from("locations").select("id").eq("id", parsed.data.locationId).maybeSingle(),
  ])
  if (!vendor) return { ok: false, error: "Choose a vendor." }
  if (!location) return { ok: false, error: "Choose a location." }

  const path = `order-imports/${parsed.data.vendorId}/${crypto.randomUUID()}.pdf`
  const { data: imp, error } = await supabase
    .from("order_imports")
    .insert({
      vendor_id: parsed.data.vendorId,
      location_id: parsed.data.locationId,
      file_path: path,
      file_name: parsed.data.fileName,
      file_size: parsed.data.fileSize,
      uploaded_by_email: email,
    })
    .select("id")
    .single()
  if (error || !imp) return { ok: false, error: "Couldn't start the upload." }

  const { data: signed, error: signError } = await supabase.storage.from("invoices").createSignedUploadUrl(path)
  if (signError || !signed) {
    await supabase.from("order_imports").delete().eq("id", imp.id)
    return { ok: false, error: "Couldn't start the upload." }
  }

  return { ok: true, id: imp.id, path: signed.path, token: signed.token }
}

// --- Review ----------------------------------------------------------------

const reviewSchema = z.object({
  importId: uuid,
  vendorOrderNumber: optionalText(60, "Order numbers are 60 characters or fewer."),
  orderDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the order date.")
    .nullable(),
  notes: optionalText(2000, "Notes are 2,000 characters or fewer."),
  lines: z
    .array(
      z.object({
        id: uuid.nullable(),
        description: z.string().trim().min(1, "Each line needs a description.").max(300),
        vendorItemCode: optionalText(60, "Item numbers are 60 characters or fewer."),
        productId: uuid.nullable(),
        quantity: z.number().min(0).max(100000, "Quantities must be 100,000 or less.").nullable(),
        unitId: uuid.nullable(),
        unitPrice: z.number().min(0, "Prices can't be negative.").max(100000).nullable(),
        isSkipped: z.boolean(),
      }),
    )
    .max(300, "An order can have up to 300 lines."),
})

async function saveReview(
  supabase: NonNullable<Awaited<ReturnType<typeof getAdminSession>>>["supabase"],
  v: z.infer<typeof reviewSchema>,
): Promise<Result> {
  if (v.orderDate) {
    const date = new Date(`${v.orderDate}T12:00:00Z`)
    if (Number.isNaN(date.getTime()) || date.getTime() > Date.now() + 36 * 3600 * 1000) {
      return { ok: false, error: "The order date can't be in the future." }
    }
  }

  const { data: imp } = await supabase.from("order_imports").select("id, status").eq("id", v.importId).maybeSingle()
  if (!imp) return { ok: false, error: "Uploaded order not found." }
  if (!EDITABLE.includes(imp.status)) {
    return { ok: false, error: imp.status === "imported" ? "This order was already imported." : "The order is still being read." }
  }

  const { data: existingRows } = await supabase
    .from("order_import_lines")
    .select("id, line_no, product_id, match_source")
    .eq("import_id", v.importId)
  const existing = new Map((existingRows ?? []).map((r) => [r.id as string, r]))
  if (v.lines.some((l) => l.id && !existing.has(l.id))) {
    return { ok: false, error: "The lines changed since you opened this page. Reload and try again." }
  }

  const productIds = [...new Set(v.lines.map((l) => l.productId).filter((id): id is string => Boolean(id)))]
  const unitIds = [...new Set(v.lines.map((l) => l.unitId).filter((id): id is string => Boolean(id)))]
  const [{ data: products }, { data: units }] = await Promise.all([
    productIds.length
      ? supabase.from("products").select("id").in("id", productIds)
      : Promise.resolve({ data: [] as { id: string }[] }),
    unitIds.length
      ? supabase.from("item_units").select("id, product_id").in("id", unitIds)
      : Promise.resolve({ data: [] as { id: string; product_id: string }[] }),
  ])
  const knownProducts = new Set((products ?? []).map((p) => p.id as string))
  const unitProduct = new Map((units ?? []).map((u) => [u.id as string, u.product_id as string]))
  for (const line of v.lines) {
    if (line.productId && !knownProducts.has(line.productId)) {
      return { ok: false, error: `"${line.description}" is matched to a product that no longer exists.` }
    }
    if (line.unitId && (!line.productId || unitProduct.get(line.unitId) !== line.productId)) {
      return { ok: false, error: `Choose the unit again for "${line.description}".` }
    }
  }

  let nextLineNo = Math.max(0, ...(existingRows ?? []).map((r) => Number(r.line_no))) + 1
  for (const line of v.lines) {
    const fields = {
      description: line.description,
      vendor_item_code: line.vendorItemCode,
      product_id: line.productId,
      quantity: line.quantity,
      unit_id: line.productId ? line.unitId : null,
      unit_price: line.unitPrice,
      is_skipped: line.isSkipped,
    }
    if (line.id) {
      const before = existing.get(line.id)!
      const matchSource = !line.productId ? null : before.product_id === line.productId ? before.match_source : "manual"
      const { error } = await supabase
        .from("order_import_lines")
        .update({ ...fields, match_source: matchSource })
        .eq("id", line.id)
        .eq("import_id", v.importId)
      if (error) return { ok: false, error: "Couldn't save the lines." }
    } else {
      const { error } = await supabase.from("order_import_lines").insert({
        ...fields,
        import_id: v.importId,
        line_no: nextLineNo++,
        match_source: line.productId ? "manual" : null,
      })
      if (error) return { ok: false, error: "Couldn't add the line." }
    }
  }

  const { error } = await supabase
    .from("order_imports")
    .update({
      status: "needs_review",
      vendor_order_number: v.vendorOrderNumber,
      order_date: v.orderDate,
      notes: v.notes,
      updated_at: new Date().toISOString(),
    })
    .eq("id", v.importId)
  if (error) return { ok: false, error: "Couldn't save the order details." }
  return { ok: true, id: v.importId }
}

export async function saveOrderImportReview(input: unknown): Promise<Result> {
  const parsed = reviewSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed)
  const session = await getAdminSession("orders.manage")
  if (!session) return UNAUTHORIZED
  const result = await saveReview(session.supabase, parsed.data)
  revalidate()
  return result
}

/** Saves the review, then turns the upload into a placed supplier order. */
export async function importOrder(input: unknown): Promise<Result> {
  const parsed = reviewSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed)
  const session = await getAdminSession("orders.manage")
  if (!session) return UNAUTHORIZED

  const saved = await saveReview(session.supabase, parsed.data)
  if (!saved.ok) return saved

  const { data, error } = await session.supabase.rpc("finalize_order_import", { p_import_id: parsed.data.importId })
  revalidate()
  if (error) {
    const known = ["P0001", "P0002", "22023"].includes(error.code ?? "")
    if (!known) console.error("[order-imports] finalize failed", error)
    return { ok: false, error: known ? error.message : "Couldn't import the order. Your review was saved." }
  }
  return { ok: true, id: data as string }
}

export async function deleteOrderImport(importId: unknown): Promise<Result> {
  const parsed = uuid.safeParse(importId)
  if (!parsed.success) return { ok: false, error: "Invalid upload." }
  const session = await getAdminSession("orders.manage")
  if (!session) return UNAUTHORIZED
  const { supabase } = session

  const { data: imp } = await supabase.from("order_imports").select("file_path, status").eq("id", parsed.data).maybeSingle()
  if (!imp) return { ok: false, error: "Uploaded order not found." }
  if (imp.status === "imported") return { ok: false, error: "Imported orders can't be deleted here." }

  const { error } = await supabase.from("order_imports").delete().eq("id", parsed.data)
  if (error) return { ok: false, error: "Couldn't delete the upload." }
  await supabase.storage.from("invoices").remove([imp.file_path])
  revalidate()
  return { ok: true }
}

// --- Quick add product -----------------------------------------------------

export type OrderImportAddedProduct = QuickAddedProduct & { base_unit: string; units: ProductUnit[] }

/** Creates a catalog product from an unmatched order line, using the upload's vendor. */
export async function quickAddOrderImportProduct(
  input: unknown,
): Promise<Result & { product?: OrderImportAddedProduct; warning?: string }> {
  const parsed = quickAddFields.extend({ importId: uuid }).safeParse(input)
  if (!parsed.success) return invalid(parsed)
  const session = await getAdminSession(["inventory.manage"])
  if (!session) return UNAUTHORIZED
  if (!session.permissions.includes("orders.manage")) return UNAUTHORIZED
  const { supabase } = session

  const { data: imp } = await supabase
    .from("order_imports")
    .select("vendor_id, status")
    .eq("id", parsed.data.importId)
    .maybeSingle()
  if (!imp) return { ok: false, error: "Uploaded order not found." }
  if (!EDITABLE.includes(imp.status)) return { ok: false, error: "This upload can no longer be changed." }

  const result = await createQuickProduct(supabase, imp.vendor_id, parsed.data)
  if (!result.ok || !result.product) return { ok: false, error: result.error ?? "Couldn't add the product." }

  const { data: row } = await supabase
    .from("products")
    .select("base_unit, item_units!item_units_product_id_fkey(id, name, factor, is_purchase_unit)")
    .eq("id", result.product.id)
    .maybeSingle()
  const units = ((row?.item_units ?? []) as ProductUnit[]).map((u) => ({ ...u, factor: Number(u.factor) }))
  return {
    ...result,
    product: { ...result.product, base_unit: (row?.base_unit as string | undefined) ?? "each", units },
  }
}
