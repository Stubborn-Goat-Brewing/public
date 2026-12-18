"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { getAdminSession } from "@/lib/admin/guard"
import { INVOICE_LINE_TYPES, INVOICE_MAX_BYTES } from "@/lib/inventory/invoices"
import type { BarCategory } from "@/lib/inventory/format"
import { slugify } from "@/lib/inventory/item-setup"
import { saveProduct } from "./actions"

type Result = { ok: boolean; error?: string; id?: string }
type UploadResult = Result & { path?: string; token?: string }

const UNAUTHORIZED: Result = { ok: false, error: "You do not have permission to do that, or your session expired." }
const uuid = z.string().uuid()
const money = z.number().min(-1_000_000).max(1_000_000).nullable()

function invalid(parsed: { error: z.ZodError }): Result {
  return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input." }
}

function revalidate() {
  revalidatePath("/admin/inventory", "layout")
}

// --- Upload ----------------------------------------------------------------

export async function startInvoiceUpload(input: unknown): Promise<UploadResult> {
  const parsed = z
    .object({
      orderId: uuid.nullable(),
      vendorId: uuid,
      fileName: z.string().trim().min(1).max(200),
      fileSize: z.number().int().positive().max(INVOICE_MAX_BYTES, "Invoices must be 20 MB or smaller."),
    })
    .safeParse(input)
  if (!parsed.success) return invalid(parsed)
  if (!/\.pdf$/i.test(parsed.data.fileName)) return { ok: false, error: "Upload a PDF file." }

  const session = await getAdminSession("orders.manage")
  if (!session) return UNAUTHORIZED
  const { supabase, email } = session

  const { data: vendor } = await supabase.from("vendors").select("id").eq("id", parsed.data.vendorId).maybeSingle()
  if (!vendor) return { ok: false, error: "Choose a vendor." }
  if (parsed.data.orderId) {
    const { data: order } = await supabase.from("purchase_orders").select("id").eq("id", parsed.data.orderId).maybeSingle()
    if (!order) return { ok: false, error: "Order not found." }
  }

  const path = `${parsed.data.vendorId}/${crypto.randomUUID()}.pdf`
  const { data: invoice, error } = await supabase
    .from("invoices")
    .insert({
      purchase_order_id: parsed.data.orderId,
      vendor_id: parsed.data.vendorId,
      file_path: path,
      file_name: parsed.data.fileName,
      file_size: parsed.data.fileSize,
      uploaded_by_email: email,
    })
    .select("id")
    .single()
  if (error || !invoice) return { ok: false, error: "Couldn't start the upload." }

  const { data: signed, error: signError } = await supabase.storage.from("invoices").createSignedUploadUrl(path)
  if (signError || !signed) {
    await supabase.from("invoices").delete().eq("id", invoice.id)
    return { ok: false, error: "Couldn't start the upload." }
  }

  return { ok: true, id: invoice.id, path: signed.path, token: signed.token }
}

// --- Review ----------------------------------------------------------------

const lineSchema = z
  .object({
    line_type: z.enum(INVOICE_LINE_TYPES),
    vendor_item_code: z
      .string()
      .trim()
      .max(60)
      .nullable()
      .transform((v) => v || null),
    description: z.string().trim().min(1, "Every line needs a description.").max(300),
    quantity: z.number().min(-100_000).max(100_000).nullable(),
    unit: z.enum(["case", "each"]).nullable(),
    list_unit_price: z.number().min(-100_000).max(100_000).nullable(),
    unit_discount: z.number().min(0, "Enter line discounts as a positive amount.").max(100_000).nullable(),
    unit_price: z.number().min(-100_000).max(100_000).nullable(),
    extended_price: money,
    product_id: uuid.nullable(),
    match_source: z.enum(["code", "ai", "manual"]).nullable(),
  })
  .transform((l) => {
    const discount = l.unit_discount && l.unit_discount > 0 ? l.unit_discount : null
    const unitPrice =
      l.unit_price ?? (l.list_unit_price !== null ? Math.round((l.list_unit_price - (discount ?? 0)) * 10000) / 10000 : null)
    return { ...l, unit_discount: discount, unit_price: unitPrice }
  })
  .refine(
    (l) => l.list_unit_price === null || l.unit_discount === null || l.unit_discount <= Math.abs(l.list_unit_price),
    { message: "A line discount can't be larger than its list price." },
  )

const reviewSchema = z.object({
  invoiceId: uuid,
  header: z.object({
    invoice_number: z
      .string()
      .trim()
      .max(60)
      .nullable()
      .transform((v) => v || null),
    invoice_date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a valid invoice date.")
      .nullable(),
    subtotal: money,
    tax: money,
    deposits: money,
    discounts: z.number().min(0, "Enter the invoice discount as a positive amount.").max(1_000_000).nullable(),
    allocate_discounts: z.boolean(),
    total: money,
    notes: z
      .string()
      .max(2000)
      .nullable()
      .transform((v) => v || null),
  }),
  lines: z.array(lineSchema).max(300),
})

export async function saveInvoiceReview(input: unknown): Promise<Result> {
  const parsed = reviewSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed)
  const session = await getAdminSession("orders.manage")
  if (!session) return UNAUTHORIZED
  const { supabase } = session
  const { invoiceId, header, lines } = parsed.data

  const { data: invoice } = await supabase
    .from("invoices")
    .select("id, status, purchase_order_id")
    .eq("id", invoiceId)
    .maybeSingle()
  if (!invoice) return { ok: false, error: "Invoice not found." }
  if (invoice.status !== "needs_review" && invoice.status !== "failed") {
    return { ok: false, error: "Only invoices waiting for review can be edited." }
  }

  // Order-line links are derived here rather than trusted from the client, across every linked order.
  const { data: links } = await supabase
    .from("invoice_purchase_orders")
    .select("purchase_order_id")
    .eq("invoice_id", invoiceId)
  const orderIds = (links ?? []).map((l) => l.purchase_order_id as string)
  const { data: orderLines } = orderIds.length
    ? await supabase.from("purchase_order_lines").select("id, product_id").in("purchase_order_id", orderIds)
    : { data: [] as { id: string; product_id: string }[] }
  const orderLineByProduct = new Map<string, string>()
  for (const l of orderLines ?? []) {
    if (!orderLineByProduct.has(l.product_id as string)) orderLineByProduct.set(l.product_id as string, l.id as string)
  }

  const { data: existing } = await supabase.from("invoice_lines").select("id").eq("invoice_id", invoiceId)

  if (lines.length) {
    const { error } = await supabase.from("invoice_lines").insert(
      lines.map((l, i) => {
        const productId = l.line_type === "product" ? l.product_id : null
        return {
          invoice_id: invoiceId,
          line_no: i + 1,
          ...l,
          product_id: productId,
          match_source: productId ? l.match_source ?? "manual" : null,
          purchase_order_line_id: productId ? (orderLineByProduct.get(productId) ?? null) : null,
        }
      }),
    )
    if (error) return { ok: false, error: "Couldn't save the lines. Check that each matched product still exists." }
  }
  const oldIds = (existing ?? []).map((l) => l.id as string)
  if (oldIds.length) {
    const { error } = await supabase.from("invoice_lines").delete().in("id", oldIds)
    if (error) return { ok: false, error: "Couldn't replace the previous lines. Reload and try again." }
  }

  const { error } = await supabase
    .from("invoices")
    .update({ ...header, status: "needs_review", updated_at: new Date().toISOString() })
    .eq("id", invoiceId)
  if (error) {
    return {
      ok: false,
      error: error.message.includes("invoice_number") ? "Invoice number is too long." : "Couldn't save the invoice.",
    }
  }
  await supabase.rpc("refresh_invoice_flags", { p_invoice_id: invoiceId })

  revalidate()
  return { ok: true, id: invoiceId }
}

async function invoiceRpc(fn: string, invoiceId: unknown): Promise<Result> {
  const parsed = uuid.safeParse(invoiceId)
  if (!parsed.success) return invalid(parsed)
  const session = await getAdminSession("orders.manage")
  if (!session) return UNAUTHORIZED
  const { error } = await session.supabase.rpc(fn, { p_invoice_id: parsed.data })
  if (error) return { ok: false, error: error.message }
  revalidate()
  return { ok: true, id: parsed.data }
}

export async function approveInvoice(invoiceId: unknown) {
  return invoiceRpc("approve_invoice_v2", invoiceId)
}

export async function reopenInvoice(invoiceId: unknown) {
  return invoiceRpc("reopen_invoice", invoiceId)
}

export async function deleteInvoice(invoiceId: unknown): Promise<Result> {
  const parsed = uuid.safeParse(invoiceId)
  if (!parsed.success) return invalid(parsed)
  const session = await getAdminSession("orders.manage")
  if (!session) return UNAUTHORIZED
  const { supabase } = session

  const { data: invoice } = await supabase
    .from("invoices")
    .select("id, status, file_path, purchase_order_id")
    .eq("id", parsed.data)
    .maybeSingle()
  if (!invoice) return { ok: false, error: "Invoice not found." }
  if (invoice.status === "approved") return { ok: false, error: "Reopen an approved invoice before deleting it." }

  const { data: payments } = await supabase.from("invoice_payments").select("id").eq("invoice_id", parsed.data).limit(1)
  if (payments?.length) return { ok: false, error: "This invoice has payments recorded. Void it instead." }
  const { data: files } = await supabase.from("invoice_files").select("path").eq("invoice_id", parsed.data)
  const paths = [...new Set([invoice.file_path, ...(files ?? []).map((f) => f.path as string)].filter(Boolean))] as string[]

  const { error } = await supabase.from("invoices").delete().eq("id", parsed.data)
  if (error) return { ok: false, error: "Couldn't delete the invoice." }
  if (paths.length) await supabase.storage.from("invoices").remove(paths)

  revalidate()
  return { ok: true, id: invoice.purchase_order_id ?? undefined }
}

// --- Quick add product -----------------------------------------------------

export type QuickAddedProduct = {
  id: string
  label: string
  units_per_case: number
  order_unit: "case" | "each" | "either"
  vendor_item_code: string | null
}

const newName = z
  .string()
  .transform((v) => v.trim().replace(/\s+/g, " "))
  .pipe(z.string().max(80, "Category names are 80 characters or fewer."))
  .nullable()
  .transform((v) => v || null)

/** The legacy product type drives the Item ID code; derive it from the category picked. */
function legacyCategory(categorySlug: string | null, subName: string | null): BarCategory {
  const s = (subName ?? "").toLowerCase()
  if (s.includes("beer")) return "Beer"
  if (s.includes("wine")) return "Wine"
  if (s.includes("liquor") || s.includes("spirit")) return "Liquor"
  if (s.includes("cocktail")) return "RTD Cocktail"
  if (s.includes("mixer")) return "Mixer"
  if (categorySlug === "nonalcoholic") return "NA Beverage"
  return "Other"
}

/**
 * Creates a catalog product from an unmatched invoice line. The vendor comes
 * from the invoice, and saveProduct does the full validation and Item ID.
 * A new category, subcategory, or container size can be created inline.
 */
export async function quickAddInvoiceProduct(
  input: unknown,
): Promise<Result & { product?: QuickAddedProduct; warning?: string }> {
  const parsed = z
    .object({
      invoiceId: uuid,
      brand: z.string(),
      name: z.string(),
      categoryId: z.number().int().positive().nullable(),
      newCategory: newName,
      subcategoryId: z.number().int().positive().nullable(),
      newSubcategory: newName,
      container_size: z.string(),
      units_per_case: z.number(),
      order_unit: z.enum(["case", "each", "either"], { error: "Choose how this product is ordered." }),
      vendor_item_code: z
        .string()
        .trim()
        .max(60, "Item numbers are 60 characters or fewer.")
        .nullable()
        .transform((v) => v || null),
    })
    .safeParse(input)
  if (!parsed.success) return invalid(parsed)
  const session = await getAdminSession("inventory.manage")
  if (!session) return UNAUTHORIZED
  const { supabase } = session
  const v = parsed.data

  const { data: invoice } = await supabase
    .from("invoices")
    .select("vendor_id, status")
    .eq("id", v.invoiceId)
    .maybeSingle()
  if (!invoice) return { ok: false, error: "Invoice not found." }
  if (invoice.status !== "needs_review" && invoice.status !== "failed") {
    return { ok: false, error: "Reopen the invoice before adding products to it." }
  }

  if (!v.categoryId && !v.newCategory) return { ok: false, error: "Choose or add a category." }

  // Resolve the category, reusing an existing one with the same name.
  let category: { id: number; slug: string } | null = null
  if (v.categoryId) {
    const { data } = await supabase.from("inventory_categories").select("id, slug").eq("id", v.categoryId).maybeSingle()
    if (!data) return { ok: false, error: "That category no longer exists." }
    category = data
  } else if (v.newCategory) {
    const { data: existing } = await supabase
      .from("inventory_categories")
      .select("id, slug")
      .ilike("name", v.newCategory.replace(/[%_\\]/g, "\\$&"))
      .maybeSingle()
    if (existing) {
      category = existing
    } else {
      const slug = slugify(v.newCategory)
      if (slug.length < 2) return { ok: false, error: "Use at least two letters or numbers in the category name." }
      const { data: last } = await supabase
        .from("inventory_categories")
        .select("sort_order")
        .order("sort_order", { ascending: false })
        .limit(1)
        .maybeSingle()
      const { data, error } = await supabase
        .from("inventory_categories")
        .insert({ name: v.newCategory, slug, sort_order: (last?.sort_order ?? 0) + 1 })
        .select("id, slug")
        .single()
      if (error) {
        return { ok: false, error: error.code === "23505" ? "A category with that name already exists." : "Couldn't add the category." }
      }
      category = data
    }
  }
  if (!category) return { ok: false, error: "Choose or add a category." }

  let subcategory: { id: number; name: string } | null = null
  if (v.subcategoryId) {
    const { data } = await supabase
      .from("inventory_subcategories")
      .select("id, name")
      .eq("id", v.subcategoryId)
      .eq("category_id", category.id)
      .maybeSingle()
    if (!data) return { ok: false, error: "That subcategory isn't part of the chosen category." }
    subcategory = data
  } else if (v.newSubcategory) {
    const { data: existing } = await supabase
      .from("inventory_subcategories")
      .select("id, name")
      .eq("category_id", category.id)
      .ilike("name", v.newSubcategory.replace(/[%_\\]/g, "\\$&"))
      .maybeSingle()
    if (existing) {
      subcategory = existing
    } else {
      const { data: last } = await supabase
        .from("inventory_subcategories")
        .select("sort_order")
        .eq("category_id", category.id)
        .order("sort_order", { ascending: false })
        .limit(1)
        .maybeSingle()
      const { data, error } = await supabase
        .from("inventory_subcategories")
        .insert({ category_id: category.id, name: v.newSubcategory, sort_order: (last?.sort_order ?? 0) + 1 })
        .select("id, name")
        .single()
      if (error) return { ok: false, error: "Couldn't add the subcategory." }
      subcategory = data
    }
  }

  // Reuse an existing container size's spelling when only the case differs.
  let containerSize = v.container_size.trim().replace(/\s+/g, " ")
  if (containerSize) {
    const { data: sizeMatch } = await supabase
      .from("bar_products")
      .select("container_size")
      .ilike("container_size", containerSize.replace(/[%_\\]/g, "\\$&"))
      .limit(1)
      .maybeSingle()
    if (sizeMatch?.container_size) containerSize = sizeMatch.container_size as string
  }

  const saved = await saveProduct({
    vendor_id: invoice.vendor_id,
    brand: v.brand,
    name: v.name,
    category: legacyCategory(category.slug, subcategory?.name ?? null),
    container_size: containerSize,
    units_per_case: v.units_per_case,
    order_unit: v.order_unit,
    status: "carry",
    notes: null,
    locations: [],
  })
  if (!saved.ok || !saved.id) return { ok: false, error: saved.error ?? "Couldn't add the product." }

  let warning: string | undefined
  const { error: catError } = await supabase
    .from("bar_products")
    .update({ category_id: category.id, subcategory_id: subcategory?.id ?? null })
    .eq("id", saved.id)
  if (catError) warning = "The product was added, but its category couldn't be saved. Set it on the product page."

  let code = v.vendor_item_code
  if (code) {
    const { error } = await supabase.from("vendor_products").insert({
      product_id: saved.id,
      vendor_id: invoice.vendor_id,
      vendor_item_code: code,
    })
    if (error) {
      warning =
        (warning ? `${warning} ` : "") +
        (error.code === "23505"
          ? `Item # ${code} is already assigned to another product for this vendor, so it wasn't saved on the new product.`
          : "The product was added, but its item # couldn't be saved.")
      code = null
    }
  }

  revalidate()
  const size = containerSize
  return {
    ok: true,
    id: saved.id,
    warning,
    product: {
      id: saved.id,
      label: `${v.brand.trim()} ${v.name.trim()} (${size})`,
      units_per_case: v.units_per_case,
      order_unit: v.order_unit,
      vendor_item_code: code,
    },
  }
}

// --- Vendor item numbers ---------------------------------------------------

export async function saveVendorProduct(input: unknown): Promise<Result> {
  const parsed = z
    .object({
      id: uuid.nullable(),
      productId: uuid,
      vendorId: uuid,
      code: z
        .string()
        .trim()
        .max(60, "Item numbers are 60 characters or fewer.")
        .nullable()
        .transform((v) => v || null),
      notes: z
        .string()
        .trim()
        .max(500)
        .nullable()
        .transform((v) => v || null),
    })
    .safeParse(input)
  if (!parsed.success) return invalid(parsed)
  const session = await getAdminSession("inventory.manage")
  if (!session) return UNAUTHORIZED
  const { supabase } = session
  const { id, productId, vendorId, code, notes } = parsed.data

  const row = { product_id: productId, vendor_id: vendorId, vendor_item_code: code, notes, updated_at: new Date().toISOString() }
  const { error } = id
    ? await supabase.from("vendor_products").update(row).eq("id", id).eq("product_id", productId)
    : await supabase.from("vendor_products").insert(row)
  if (error) {
    if (error.code === "23505") {
      return {
        ok: false,
        error: error.message.includes("vendor_code")
          ? "That item number is already assigned to another product for this vendor."
          : "This vendor is already listed for this product.",
      }
    }
    return { ok: false, error: "Couldn't save the vendor item." }
  }

  revalidate()
  return { ok: true }
}

export async function deleteVendorProduct(input: unknown): Promise<Result> {
  const parsed = z.object({ id: uuid, productId: uuid }).safeParse(input)
  if (!parsed.success) return invalid(parsed)
  const session = await getAdminSession("inventory.manage")
  if (!session) return UNAUTHORIZED
  const { error } = await session.supabase
    .from("vendor_products")
    .delete()
    .eq("id", parsed.data.id)
    .eq("product_id", parsed.data.productId)
  if (error) return { ok: false, error: "Couldn't remove the vendor." }
  revalidate()
  return { ok: true }
}
