"use server"

import { revalidatePath } from "next/cache"
import { after } from "next/server"
import type { SupabaseClient } from "@supabase/supabase-js"
import { z } from "zod"
import { getAdminSession } from "@/lib/admin/guard"
import { notifyCountSubmitted, notifyOrderClosed, notifyOrderSubmitted } from "@/lib/inventory/notifications"
import { ORDER_UNIT_RULES, PRODUCT_STATUSES } from "@/lib/inventory/format"
import { buildItemId, uniqueItemId } from "@/lib/inventory/sku"
import {
  ACCOUNT_TYPES,
  CONTACT_ROLES,
  isHttpUrl,
  MAX_VENDOR_CONTACTS,
  ORDERING_METHODS,
} from "@/lib/inventory/vendors"

/**
 * Count and order mutations go through security-definer RPCs that enforce the
 * workflow (draft-only edits, order -> receive -> close). These actions only
 * validate input shape and translate errors for the UI.
 */
type Result = { ok: boolean; error?: string; id?: string; removedFromOrders?: number[] }

const UNAUTHORIZED: Result = { ok: false, error: "You do not have permission to do that, or your session expired." }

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

/** Sends the operations email after the response so a mail failure never blocks the workflow. */
async function notifyAfter(send: (supabase: SupabaseClient, id: string) => Promise<void>, id: string) {
  const session = await getAdminSession()
  if (!session) return
  after(() => send(session.supabase, id))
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
  if (result.ok) {
    revalidateInventory()
    await notifyAfter(notifyCountSubmitted, parsed.data)
  }
  return result
}

// --- Orders ----------------------------------------------------------------

export async function recordOrderLine(input: unknown): Promise<Result> {
  const parsed = z
    .object({
      lineId: uuid,
      qty,
      unit: z.enum(["case", "each"]).nullable(),
      at: isoDate,
      notes: notes(500),
      notOrderedReason: z.string().trim().max(500, "Reason is too long.").nullable().optional(),
    })
    .safeParse(input)
  if (!parsed.success) return invalid(parsed)
  if ((parsed.data.qty ?? 0) > 0 && !parsed.data.at) {
    return { ok: false, error: "Enter the date the item was ordered." }
  }
  const reason = parsed.data.notOrderedReason || null
  if (parsed.data.qty === 0 && !reason) {
    return { ok: false, error: "Enter a reason this item was not ordered." }
  }
  return callRpc("record_order_line", {
    p_line_id: parsed.data.lineId,
    p_qty: parsed.data.qty,
    p_unit: parsed.data.qty === null ? null : parsed.data.unit,
    p_ordered_at: parsed.data.at,
    p_notes: parsed.data.notes,
    p_not_ordered_reason: parsed.data.qty === 0 ? reason : null,
  })
}

/** `qty` is in the unit the line was ordered in (cases or each). */
export async function recordReceiptLine(input: unknown): Promise<Result> {
  const parsed = z.object({ lineId: uuid, qty, at: isoDate }).safeParse(input)
  if (!parsed.success) return invalid(parsed)
  return callRpc("record_receipt_line", {
    p_line_id: parsed.data.lineId,
    p_qty: parsed.data.qty,
    p_received_at: parsed.data.at,
  })
}

/** Marks an ordered item as not received with a reason, or clears it when `reason` is null. */
export async function recordLineNotReceived(input: unknown): Promise<Result> {
  const parsed = z
    .object({
      lineId: uuid,
      reason: z.enum(["partial", "cancelled", "backordered", "discontinued", "out_of_stock", "other"]).nullable(),
      note: z.string().trim().max(50, "Reason must be 50 characters or fewer.").nullable().optional(),
      at: isoDate,
    })
    .safeParse(input)
  if (!parsed.success) return invalid(parsed)
  const note = parsed.data.reason === "other" ? parsed.data.note || null : null
  if (parsed.data.reason === "other" && !note) {
    return { ok: false, error: "Enter a short reason this item was not received." }
  }
  return callRpc("record_line_not_received", {
    p_line_id: parsed.data.lineId,
    p_reason: parsed.data.reason,
    p_note: note,
    p_at: parsed.data.reason ? parsed.data.at : null,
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

async function orderTransition(
  fn: string,
  poId: unknown,
  notify?: (supabase: SupabaseClient, id: string) => Promise<void>,
): Promise<Result> {
  const parsed = uuid.safeParse(poId)
  if (!parsed.success) return invalid(parsed)
  const result = await callRpc(fn, { p_po_id: parsed.data })
  if (result.ok) {
    revalidateInventory()
    if (notify) await notifyAfter(notify, parsed.data)
  }
  return result
}

export async function completeOrdering(poId: unknown) {
  return orderTransition("complete_purchase_order_ordering", poId, notifyOrderSubmitted)
}

export async function reopenOrdering(poId: unknown) {
  return orderTransition("reopen_purchase_order_ordering", poId)
}

export async function reopenOrder(poId: unknown) {
  return orderTransition("reopen_purchase_order", poId)
}

export async function closeOrder(poId: unknown) {
  return orderTransition("close_purchase_order", poId, notifyOrderClosed)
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
  /** Required for new products; existing products keep theirs (changed in Item setup) when omitted. */
  subcategory_id: z.number().int().positive().optional(),
  container_size: z
    .string()
    .transform((v) => v.trim().replace(/\s+/g, " "))
    .pipe(z.string().min(1, "Choose or enter a container size.").max(40, "Container size must be 40 characters or fewer.")),
  units_per_case: z.number().int().min(1, "Units per case must be at least 1.").max(1000),
  order_unit: z.enum(ORDER_UNIT_RULES, { error: "Choose how this product is ordered." }),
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
  const session = await getAdminSession("inventory.manage")
  if (!session) return UNAUTHORIZED
  const parsed = productSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed)
  const { id, locations, subcategory_id, ...rest } = parsed.data
  const { supabase } = session

  const { data: vendor } = await supabase
    .from("vendors")
    .select("code")
    .eq("id", rest.vendor_id)
    .maybeSingle()
  if (!vendor) return { ok: false, error: "Choose a vendor." }

  let current: { sku: string; vendor_id: string; subcategory_id: number | null; name: string; status: string } | null =
    null
  if (id) {
    const { data } = await supabase
      .from("products")
      .select("sku, vendor_id, subcategory_id, name, status")
      .eq("id", id)
      .maybeSingle()
    if (!data) return { ok: false, error: "Product not found." }
    current = data
  }

  const subcategoryId = subcategory_id ?? current?.subcategory_id ?? null
  if (!subcategoryId) return { ok: false, error: "Choose a subcategory." }
  const { data: subcategory } = await supabase
    .from("inventory_subcategories")
    .select("code")
    .eq("id", subcategoryId)
    .maybeSingle()
  if (!subcategory) return { ok: false, error: "That subcategory no longer exists." }

  // Keep an existing Item ID unless one of the parts it is built from changed.
  let sku = current?.sku
  const idInputsChanged =
    !current ||
    current.vendor_id !== rest.vendor_id ||
    current.subcategory_id !== subcategoryId ||
    current.name.trim().toLowerCase() !== rest.name.toLowerCase()
  if (idInputsChanged) {
    const base = buildItemId(vendor.code as string, subcategory.code as string, rest.name)
    if (!base) return { ok: false, error: "Enter a product name with letters or numbers." }
    let query = supabase.from("products").select("sku").like("sku", `${base.slice(0, -1)}%`)
    if (id) query = query.neq("id", id)
    const { data: existing } = await query
    const next = uniqueItemId(base, new Set((existing ?? []).map((r) => r.sku as string)))
    if (!next) return { ok: false, error: "Too many products share that Item ID. Adjust the product name." }
    sku = next
  }
  // The products_sync_category trigger fills category_id and category from the subcategory.
  const fields = { ...rest, sku, subcategory_id: subcategoryId }

  // Mirrors the products_remove_discontinued_from_open_orders trigger, which
  // deletes these lines silently, so the admin can be told what was removed.
  let removedFromOrders: number[] = []
  if (id && rest.status === "discontinue" && current?.status !== "discontinue") {
    const { data: lines } = await supabase
      .from("purchase_order_lines")
      .select("ordered_qty, purchase_orders!inner(order_number, status)")
      .eq("product_id", id)
      .eq("purchase_orders.status", "open")
      .is("ordered_at", null)
      .is("received_qty", null)
    removedFromOrders = [
      ...new Set(
        (lines ?? [])
          .filter((l) => !l.ordered_qty)
          .map((l) => {
            const po = l.purchase_orders as unknown as { order_number: number } | { order_number: number }[]
            return Array.isArray(po) ? po[0]?.order_number : po.order_number
          })
          .filter((n): n is number => typeof n === "number"),
      ),
    ].sort((a, b) => a - b)
  }

  let productId = id
  if (productId) {
    const { error } = await supabase.from("products").update(fields).eq("id", productId)
    if (error) return { ok: false, error: productError(error) }
  } else {
    const { data: last } = await supabase
      .from("products")
      .select("sort_order")
      .order("sort_order", { ascending: false })
      .limit(1)
      .maybeSingle()
    const { data, error } = await supabase
      .from("products")
      .insert({ ...fields, sort_order: (last?.sort_order ?? 0) + 10 })
      .select("id")
      .single()
    if (error) return { ok: false, error: productError(error) }
    productId = data.id as string
  }

  if (locations.length) {
    const { error } = await supabase
      .from("product_locations")
      .upsert(
        // New products start with every location at the chosen status; edits keep each location's own status.
        locations.map((l) => ({ ...l, product_id: productId, ...(id ? {} : { status: rest.status }) })),
        { onConflict: "product_id,location_id" },
      )
    if (error) return { ok: false, error: error.message }
  }

  revalidateInventory()
  return { ok: true, id: productId, removedFromOrders }
}

export async function deleteProduct(id: unknown): Promise<Result> {
  const session = await getAdminSession("inventory.manage")
  if (!session) return UNAUTHORIZED
  const parsed = uuid.safeParse(id)
  if (!parsed.success) return invalid(parsed)
  const { error } = await session.supabase.rpc("delete_product", { p_product_id: parsed.data })
  if (error) {
  if (error.code === "23503") {
  return {
  ok: false,
  error: "This product is still in use. Set it to Discontinue instead, or merge it into another product.",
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

const optionalEmail = (message: string) =>
  optionalText(254).refine((v) => v === null || z.string().email().safeParse(v).success, message)

const contactSchema = z.object({
  name: z.string().trim().min(1, "Enter a name for each contact.").max(120),
  title: optionalText(120),
  company: optionalText(120),
  phone: optionalText(40),
  email: optionalEmail("Enter a valid email for each contact."),
  roles: z.array(z.enum(CONTACT_ROLES)).max(CONTACT_ROLES.length).default([]),
})

const vendorSchema = z
  .object({
    id: uuid.optional(),
    name: z.string().trim().min(1, "Enter a vendor name.").max(120),
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9]{2}$/, "Vendor code must be exactly two letters or numbers."),
    website: optionalText(300).refine(
      (v) => v === null || isHttpUrl(v),
      "Enter the full website address, starting with https://.",
    ),
    phone: optionalText(40),
    email: optionalEmail("Enter a valid vendor email."),
    provides_products: z.boolean(),
    provides_services: z.boolean(),
    ordering_url: optionalText(300).refine(
      (v) => v === null || isHttpUrl(v),
      "Enter the full ordering URL, starting with https://.",
    ),
    ordering_method: z.enum(ORDERING_METHODS).nullable(),
    online_account_type: z.enum(ACCOUNT_TYPES).nullable(),
    account_number: optionalText(80),
    address: optionalText(500),
    ordering_notes: optionalText(1000),
    notes: optionalText(2000),
    is_active: z.boolean(),
    contacts: z.array(contactSchema).max(MAX_VENDOR_CONTACTS, `Add up to ${MAX_VENDOR_CONTACTS} contacts.`),
    // Only sent when the admin enters or replaces the shared login. A blank
    // password keeps the one already stored.
    credentials: z
      .object({
        username: z.string().trim().min(1, "Enter the shared account username.").max(254),
        password: z.string().max(512, "Password is too long."),
      })
      .nullable()
      .optional(),
  })
  .refine((v) => v.provides_products || v.provides_services, {
    message: "Choose whether this vendor supplies products, provides services, or both.",
  })
  .transform((v) => {
    // Ordering details only apply to product vendors; clear them otherwise.
    const method = v.provides_products ? v.ordering_method : null
    const online = method === "online"
    return {
      ...v,
      ordering_method: method,
      ordering_url: online ? v.ordering_url : null,
      online_account_type: online ? v.online_account_type : null,
    }
  })
  .refine((v) => v.ordering_method !== "online" || v.online_account_type !== null, {
    message: "Choose whether the ordering site uses a shared or individual account.",
  })

export async function saveVendor(input: unknown): Promise<Result> {
  const session = await getAdminSession("inventory.manage")
  if (!session) return UNAUTHORIZED
  const parsed = vendorSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed)
  const { id: existingId, contacts, credentials, ...fields } = parsed.data
  const { supabase } = session

  let id = existingId
  if (id) {
    const { error } = await supabase.from("vendors").update(fields).eq("id", id)
    if (error) return { ok: false, error: vendorError(error) }
  } else {
    const { data, error } = await supabase.from("vendors").insert(fields).select("id").single()
    if (error) return { ok: false, error: vendorError(error) }
    id = data.id as string
  }
  revalidateInventory()

  // The vendor row is saved at this point; later failures return its id so a
  // retry updates it instead of inserting a duplicate.
  const contactsResult = await supabase.rpc("save_vendor_contacts", { p_vendor_id: id, p_contacts: contacts })
  if (contactsResult.error) return { ok: false, id, error: `Vendor saved, but contacts were not: ${contactsResult.error.message}` }

  if (credentials && fields.online_account_type === "shared") {
    const { error } = await supabase.rpc("set_vendor_ordering_credentials", {
      p_vendor_id: id,
      p_username: credentials.username,
      p_password: credentials.password || null,
    })
    if (error) return { ok: false, id, error: `Vendor saved, but the shared login was not: ${error.message}` }
  }
  return { ok: true, id }
}

export async function revealVendorCredentials(
  vendorId: unknown,
): Promise<{ ok: true; username: string; password: string } | { ok: false; error: string }> {
  const session = await getAdminSession(["inventory.manage", "orders.manage"])
  if (!session) return { ok: false, error: UNAUTHORIZED.error! }
  const parsed = uuid.safeParse(vendorId)
  if (!parsed.success) return { ok: false, error: "Invalid vendor." }
  const { data, error } = await session.supabase.rpc("get_vendor_ordering_credentials", { p_vendor_id: parsed.data })
  if (error) return { ok: false, error: error.message }
  const row = (data as { username: string; password: string }[] | null)?.[0]
  if (!row) return { ok: false, error: "No shared login is stored for this vendor." }
  revalidateInventory()
  return { ok: true, username: row.username, password: row.password }
}

export async function clearVendorCredentials(vendorId: unknown): Promise<Result> {
  const parsed = uuid.safeParse(vendorId)
  if (!parsed.success) return invalid(parsed)
  const result = await callRpc("clear_vendor_ordering_credentials", { p_vendor_id: parsed.data })
  if (result.ok) revalidateInventory()
  return result
}

export async function deleteVendor(id: unknown): Promise<Result> {
  const session = await getAdminSession("inventory.manage")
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

// --- Bulk product update ----------------------------------------------------

const bulkUpdateSchema = z
  .object({
    productIds: z.array(uuid).min(1, "Select at least one product.").max(2000, "Select 2,000 products or fewer."),
    addAreaIds: z.array(uuid).max(200),
    removeAreaIds: z.array(uuid).max(200),
    locations: z
      .array(
        z.object({
          location_id: z.number().int().positive(),
          par_level: z.number().int().min(0, "Par can't be negative.").max(100000).nullable(),
          is_stocked: z.boolean().nullable(),
          status: z.enum(PRODUCT_STATUSES).nullable(),
        }),
      )
      .max(50),
  })
  .strict()
  .refine((v) => !v.addAreaIds.some((id) => v.removeAreaIds.includes(id)), {
    message: "A storage area can't be both added and removed.",
  })
  .refine(
    (v) =>
      v.addAreaIds.length > 0 ||
      v.removeAreaIds.length > 0 ||
      v.locations.some((l) => l.par_level !== null || l.is_stocked !== null || l.status !== null),
    { message: "Choose at least one change." },
  )

export async function bulkUpdateProducts(input: unknown): Promise<Result & { count?: number }> {
  const parsed = bulkUpdateSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed)
  const session = await getAdminSession()
  if (!session) return UNAUTHORIZED
  const { productIds, addAreaIds, removeAreaIds, locations } = parsed.data
  const { data, error } = await session.supabase.rpc("bulk_update_products", {
    p_product_ids: productIds,
    p_add_area_ids: addAreaIds,
    p_remove_area_ids: removeAreaIds,
    p_locations: locations,
  })
  if (error) return { ok: false, error: error.message }
  revalidateInventory()
  return { ok: true, count: typeof data === "number" ? data : productIds.length }
}

function vendorError(error: { code?: string; message: string }): string {
  if (error.code === "23505") {
    return error.message.includes("code")
      ? "Another vendor already uses that code."
      : "A vendor with that name already exists."
  }
  return error.message
}
