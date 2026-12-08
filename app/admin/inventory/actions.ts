"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { getAdminSession } from "@/lib/admin/guard"
import { BAR_CATEGORIES, CONTAINER_SIZES, PRODUCT_STATUSES } from "@/lib/inventory/format"
import { buildItemId, uniqueItemId } from "@/lib/inventory/sku"

/**
 * Count and order mutations go through security-definer RPCs that enforce the
 * workflow (draft-only edits, order -> receive -> close). These actions only
 * validate input shape and translate errors for the UI.
 */
type Result = { ok: boolean; error?: string; id?: string }

const UNAUTHORIZED: Result = { ok: false, error: "Your session expired. Sign in again." }

const uuid = z.string().uuid()
const qty = z.number().int().min(0).max(100000).nullable()
const isoDate = z.string().datetime({ offset: true }).nullable()
const notes = (max: number) =>
  z
    .string()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => v ?? null)

function revalidateInventory() {
  revalidatePath("/admin/inventory", "layout")
}

async function callRpc(fn: string, args: Record<string, unknown>): Promise<Result> {
  const session = await getAdminSession()
  if (!session) return UNAUTHORIZED
  const { data, error } = await session.supabase.rpc(fn, args)
  if (error) return { ok: false, error: error.message }
  return { ok: true, id: typeof data === "string" ? data : undefined }
}

function invalid(parsed: { error: z.ZodError }): Result {
  return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input." }
}

// --- Counts ----------------------------------------------------------------

export async function startInventoryCount(locationId: unknown): Promise<Result> {
  const parsed = z.number().int().positive().safeParse(locationId)
  if (!parsed.success) return invalid(parsed)
  const result = await callRpc("start_inventory_count", { p_location_id: parsed.data })
  if (result.ok) revalidateInventory()
  return result
}

export async function saveCountLine(lineId: unknown, onHand: unknown): Promise<Result> {
  const parsed = z.object({ lineId: uuid, onHand: qty }).safeParse({ lineId, onHand })
  if (!parsed.success) return invalid(parsed)
  return callRpc("set_inventory_count_line", {
    p_line_id: parsed.data.lineId,
    p_on_hand: parsed.data.onHand,
  })
}

export async function updateCountDetails(input: unknown): Promise<Result> {
  const parsed = z
    .object({
      countId: uuid,
      countDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a valid date."),
      notes: notes(2000),
    })
    .safeParse(input)
  if (!parsed.success) return invalid(parsed)
  const result = await callRpc("update_inventory_count", {
    p_count_id: parsed.data.countId,
    p_count_date: parsed.data.countDate,
    p_notes: parsed.data.notes,
  })
  if (result.ok) revalidateInventory()
  return result
}

export async function discardCount(countId: unknown): Promise<Result> {
  const parsed = uuid.safeParse(countId)
  if (!parsed.success) return invalid(parsed)
  const result = await callRpc("delete_inventory_count", { p_count_id: parsed.data })
  if (result.ok) revalidateInventory()
  return result
}

export async function submitCount(countId: unknown): Promise<Result> {
  const parsed = uuid.safeParse(countId)
  if (!parsed.success) return invalid(parsed)
  const result = await callRpc("submit_inventory_count", { p_count_id: parsed.data })
  if (result.ok) revalidateInventory()
  return result
}

// --- Orders ----------------------------------------------------------------

export async function recordOrderLine(input: unknown): Promise<Result> {
  const parsed = z
    .object({ lineId: uuid, qty, at: isoDate, notes: notes(500) })
    .safeParse(input)
  if (!parsed.success) return invalid(parsed)
  return callRpc("record_order_line", {
    p_line_id: parsed.data.lineId,
    p_ordered_qty: parsed.data.qty,
    p_ordered_at: parsed.data.at,
    p_notes: parsed.data.notes,
  })
}

export async function recordReceiptLine(input: unknown): Promise<Result> {
  const parsed = z.object({ lineId: uuid, qty, at: isoDate }).safeParse(input)
  if (!parsed.success) return invalid(parsed)
  return callRpc("record_receipt_line", {
    p_line_id: parsed.data.lineId,
    p_received_qty: parsed.data.qty,
    p_received_at: parsed.data.at,
  })
}

export async function addOrderLine(poId: unknown, productId: unknown): Promise<Result> {
  const parsed = z.object({ poId: uuid, productId: uuid }).safeParse({ poId, productId })
  if (!parsed.success) return invalid(parsed)
  const result = await callRpc("add_purchase_order_line", {
    p_po_id: parsed.data.poId,
    p_product_id: parsed.data.productId,
  })
  if (result.ok) revalidateInventory()
  return result
}

export async function removeOrderLine(lineId: unknown): Promise<Result> {
  const parsed = uuid.safeParse(lineId)
  if (!parsed.success) return invalid(parsed)
  const result = await callRpc("remove_purchase_order_line", { p_line_id: parsed.data })
  if (result.ok) revalidateInventory()
  return result
}

async function orderTransition(fn: string, poId: unknown): Promise<Result> {
  const parsed = uuid.safeParse(poId)
  if (!parsed.success) return invalid(parsed)
  const result = await callRpc(fn, { p_po_id: parsed.data })
  if (result.ok) revalidateInventory()
  return result
}

export async function completeOrdering(poId: unknown) {
  return orderTransition("complete_purchase_order_ordering", poId)
}

export async function reopenOrdering(poId: unknown) {
  return orderTransition("reopen_purchase_order_ordering", poId)
}

export async function closeOrder(poId: unknown) {
  return orderTransition("close_purchase_order", poId)
}

export async function updateOrderNotes(poId: unknown, value: unknown): Promise<Result> {
  const parsed = z.object({ poId: uuid, notes: notes(2000) }).safeParse({ poId, notes: value })
  if (!parsed.success) return invalid(parsed)
  const result = await callRpc("update_purchase_order_notes", {
    p_po_id: parsed.data.poId,
    p_notes: parsed.data.notes,
  })
  if (result.ok) revalidateInventory()
  return result
}

// --- Product master ----------------------------------------------------------

const productSchema = z.object({
  id: uuid.optional(),
  vendor_id: uuid,
  brand: z.string().trim().min(1, "Enter a brand.").max(120),
  name: z.string().trim().min(1, "Enter a product name.").max(160),
  category: z.enum(BAR_CATEGORIES),
  container_size: z.enum(CONTAINER_SIZES, { errorMap: () => ({ message: "Choose a container size." }) }),
  units_per_case: z.number().int().min(1, "Units per case must be at least 1.").max(1000),
  status: z.enum(PRODUCT_STATUSES),
  notes: z
    .string()
    .trim()
    .max(1000)
    .nullable()
    .optional()
    .transform((v) => (v ? v : null)),
  locations: z
    .array(
      z.object({
        location_id: z.number().int().positive(),
        is_stocked: z.boolean(),
        par_level: z.number().int().min(0, "Par cannot be negative.").max(100000),
      }),
    )
    .max(20),
})

export async function saveProduct(input: unknown): Promise<Result> {
  const session = await getAdminSession()
  if (!session) return UNAUTHORIZED
  const parsed = productSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed)
  const { id, locations, ...rest } = parsed.data
  const { supabase } = session

  const { data: vendor } = await supabase
    .from("vendors")
    .select("code")
    .eq("id", rest.vendor_id)
    .maybeSingle()
  if (!vendor) return { ok: false, error: "Choose a vendor." }

  let current: { sku: string; vendor_id: string; category: string; name: string } | null = null
  if (id) {
    const { data } = await supabase
      .from("bar_products")
      .select("sku, vendor_id, category, name")
      .eq("id", id)
      .maybeSingle()
    if (!data) return { ok: false, error: "Product not found." }
    current = data
  }

  // Keep an existing Item ID unless one of the parts it is built from changed.
  let sku = current?.sku
  const idInputsChanged =
    !current ||
    current.vendor_id !== rest.vendor_id ||
    current.category !== rest.category ||
    current.name.trim().toLowerCase() !== rest.name.toLowerCase()
  if (idInputsChanged) {
    const base = buildItemId(vendor.code as string, rest.category, rest.name)
    if (!base) return { ok: false, error: "Enter a product name with letters or numbers." }
    let query = supabase.from("bar_products").select("sku").like("sku", `${base.slice(0, -1)}%`)
    if (id) query = query.neq("id", id)
    const { data: existing } = await query
    const next = uniqueItemId(base, new Set((existing ?? []).map((r) => r.sku as string)))
    if (!next) return { ok: false, error: "Too many products share that Item ID. Adjust the product name." }
    sku = next
  }
  const fields = { ...rest, sku }

  let productId = id
  if (productId) {
    const { error } = await supabase.from("bar_products").update(fields).eq("id", productId)
    if (error) return { ok: false, error: productError(error) }
  } else {
    const { data: last } = await supabase
      .from("bar_products")
      .select("sort_order")
      .order("sort_order", { ascending: false })
      .limit(1)
      .maybeSingle()
    const { data, error } = await supabase
      .from("bar_products")
      .insert({ ...fields, sort_order: (last?.sort_order ?? 0) + 10 })
      .select("id")
      .single()
    if (error) return { ok: false, error: productError(error) }
    productId = data.id as string
  }

  if (locations.length) {
    const { error } = await supabase
      .from("bar_product_locations")
      .upsert(
        locations.map((l) => ({ ...l, product_id: productId })),
        { onConflict: "product_id,location_id" },
      )
    if (error) return { ok: false, error: error.message }
  }

  revalidateInventory()
  return { ok: true, id: productId }
}

export async function deleteProduct(id: unknown): Promise<Result> {
  const session = await getAdminSession()
  if (!session) return UNAUTHORIZED
  const parsed = uuid.safeParse(id)
  if (!parsed.success) return invalid(parsed)
  const { error } = await session.supabase.from("bar_products").delete().eq("id", parsed.data)
  if (error) {
    if (error.code === "23503") {
      return {
        ok: false,
        error: "This product has count or order history. Set it to Discontinue instead.",
      }
    }
    return { ok: false, error: error.message }
  }
  revalidateInventory()
  return { ok: true }
}

function productError(error: { code?: string; message: string }): string {
  if (error.code === "23505") return "Another product already uses that Item ID."
  return error.message
}

// --- Vendors -----------------------------------------------------------------

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => (v ? v : null))

const vendorSchema = z.object({
  id: uuid.optional(),
  name: z.string().trim().min(1, "Enter a vendor name.").max(120),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{2}$/, "Vendor code must be exactly two letters or numbers."),
  contact_name: optionalText(120),
  email: z
    .string()
    .trim()
    .max(254)
    .nullable()
    .optional()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || z.string().email().safeParse(v).success, "Enter a valid email."),
  phone: optionalText(40),
  website: optionalText(300),
  account_number: optionalText(80),
  address: optionalText(500),
  ordering_notes: optionalText(1000),
  notes: optionalText(2000),
  is_active: z.boolean(),
})

export async function saveVendor(input: unknown): Promise<Result> {
  const session = await getAdminSession()
  if (!session) return UNAUTHORIZED
  const parsed = vendorSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed)
  const { id, ...fields } = parsed.data
  const { supabase } = session

  if (id) {
    const { error } = await supabase.from("vendors").update(fields).eq("id", id)
    if (error) return { ok: false, error: vendorError(error) }
    revalidateInventory()
    return { ok: true, id }
  }
  const { data, error } = await supabase.from("vendors").insert(fields).select("id").single()
  if (error) return { ok: false, error: vendorError(error) }
  revalidateInventory()
  return { ok: true, id: data.id as string }
}

export async function deleteVendor(id: unknown): Promise<Result> {
  const session = await getAdminSession()
  if (!session) return UNAUTHORIZED
  const parsed = uuid.safeParse(id)
  if (!parsed.success) return invalid(parsed)
  const { error } = await session.supabase.from("vendors").delete().eq("id", parsed.data)
  if (error) {
    if (error.code === "23503") {
      return {
        ok: false,
        error: "This vendor has products or order history. Mark it inactive instead.",
      }
    }
    return { ok: false, error: error.message }
  }
  revalidateInventory()
  return { ok: true }
}

function vendorError(error: { code?: string; message: string }): string {
  if (error.code === "23505") {
    return error.message.includes("code")
      ? "Another vendor already uses that code."
      : "A vendor with that name already exists."
  }
  return error.message
}
