"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { getAdminSession, type AdminSession } from "@/lib/admin/guard"
import { hasAny } from "@/lib/admin/permissions"
import { AREA_TYPES, FREQUENCIES, ITEM_KINDS, WEIGHT_UNITS, slugify } from "@/lib/inventory/item-setup"
import { BASE_UNITS, dimensionOf, type BaseUnit } from "@/lib/inventory/units"

type Result = { ok: boolean; error?: string; id?: string }

const DENIED: Result = { ok: false, error: "You do not have permission to do that, or your session expired." }

async function managerSession(): Promise<AdminSession | null> {
  const session = await getAdminSession()
  if (!session || !hasAny(session.permissions, "inventory.manage")) return null
  return session
}

function invalid(error: z.ZodError): Result {
  return { ok: false, error: error.issues[0]?.message ?? "Invalid input." }
}

function dbError(error: { code?: string; message: string }): Result {
  if (error.code === "23505") return { ok: false, error: "That name is already in use." }
  if (error.code === "23503") return { ok: false, error: "That record is still in use elsewhere, so it can't be removed." }
  if (error.code === "23514") return { ok: false, error: "One of the values is out of range." }
  return { ok: false, error: error.message }
}

function done(paths: string[], id?: string): Result {
  for (const p of paths) revalidatePath(p)
  return { ok: true, id }
}

const name = (max: number) => z.string().trim().min(1, "Enter a name.").max(max)
const sortOrder = z.number().int().min(0).max(9999)
const SETUP_PATH = "/admin/inventory/setup"

/* ---------- Categories ---------- */

const categorySchema = z.object({
  id: z.number().int().positive().nullable(),
  name: name(80),
  defaultKind: z.enum(ITEM_KINDS),
  defaultFrequency: z.enum(FREQUENCIES),
  isActive: z.boolean(),
})

export async function saveCategory(input: unknown): Promise<Result> {
  const session = await managerSession()
  if (!session) return DENIED
  const parsed = categorySchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const v = parsed.data
  const row = {
    name: v.name,
    default_kind: v.defaultKind,
    default_frequency: v.defaultFrequency,
    is_active: v.isActive,
    updated_at: new Date().toISOString(),
  }
  if (v.id) {
    const { error } = await session.supabase.from("inventory_categories").update(row).eq("id", v.id)
    if (error) return dbError(error)
    return done([SETUP_PATH])
  }
  const slug = slugify(v.name)
  if (slug.length < 2) return { ok: false, error: "Use at least two letters or numbers in the name." }
  const { data, error } = await session.supabase
    .from("inventory_categories")
    .insert({ ...row, slug })
    .select("id")
    .single()
  if (error) return dbError(error)
  return done([SETUP_PATH], String(data.id))
}

const subcategorySchema = z.object({
  id: z.number().int().positive().nullable(),
  categoryId: z.number().int().positive(),
  name: name(80),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .transform((c) => (c ? c : null))
    .nullable()
    .refine((c) => c === null || /^[A-Z][A-Z0-9]{1,2}$/.test(c), "Codes are 2–3 characters: a letter, then letters or numbers."),
  frequencyOverride: z.enum(FREQUENCIES).nullable(),
  isActive: z.boolean(),
})

export async function saveSubcategory(input: unknown): Promise<Result> {
  const session = await managerSession()
  if (!session) return DENIED
  const parsed = subcategorySchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const v = parsed.data
  if (v.id && !v.code) return { ok: false, error: "Enter a code." }
  const row = {
    category_id: v.categoryId,
    name: v.name,
    // Left blank on a new subcategory, the database picks a free code from the name.
    code: v.code,
    frequency_override: v.frequencyOverride,
    is_active: v.isActive,
    updated_at: new Date().toISOString(),
  }
  const query = v.id
    ? session.supabase.from("inventory_subcategories").update(row).eq("id", v.id).select("id").single()
    : session.supabase.from("inventory_subcategories").insert(row).select("id").single()
  const { data, error } = await query
  if (error) {
    if (error.code === "23505" && error.message.includes("code")) {
      return { ok: false, error: `Another subcategory already uses the code ${v.code}.` }
    }
    return dbError(error)
  }
  return done([SETUP_PATH], String(data.id))
}

/* ---------- Storage areas ---------- */

const areaSchema = z.object({
  id: z.string().uuid().nullable(),
  locationId: z.number().int().positive(),
  name: name(60),
  areaType: z.enum(AREA_TYPES),
  sortOrder,
  isActive: z.boolean(),
})

export async function saveStorageArea(input: unknown): Promise<Result> {
  const session = await managerSession()
  if (!session) return DENIED
  const parsed = areaSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const v = parsed.data
  const row = {
    name: v.name,
    area_type: v.areaType,
    sort_order: v.sortOrder,
    is_active: v.isActive,
    updated_at: new Date().toISOString(),
  }
  // An area never moves between sites: its ledger rows are tied to the site.
  const query = v.id
    ? session.supabase.from("storage_areas").update(row).eq("id", v.id).select("id").single()
    : session.supabase
        .from("storage_areas")
        .insert({ ...row, location_id: v.locationId })
        .select("id")
        .single()
  const { data, error } = await query
  if (error) return dbError(error)
  return done([SETUP_PATH, "/admin/inventory/stock"], data.id)
}

export async function reorderStorageAreas(input: unknown): Promise<Result> {
  const session = await managerSession()
  if (!session) return DENIED
  const parsed = z
    .object({ locationId: z.number().int().positive(), ids: z.array(z.string().uuid()).min(1).max(500) })
    .safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const { locationId, ids } = parsed.data
  if (new Set(ids).size !== ids.length) return { ok: false, error: "Each area can appear only once." }

  const { data: existing, error: readError } = await session.supabase
    .from("storage_areas")
    .select("id")
    .eq("location_id", locationId)
  if (readError) return dbError(readError)
  const siteIds = new Set((existing ?? []).map((a) => a.id as string))
  if (siteIds.size !== ids.length || ids.some((id) => !siteIds.has(id))) {
    return { ok: false, error: "The area list changed. Refresh the page and try again." }
  }

  const now = new Date().toISOString()
  const results = await Promise.all(
    ids.map((id, i) =>
      session.supabase
        .from("storage_areas")
        .update({ sort_order: i + 1, updated_at: now })
        .eq("id", id)
        .eq("location_id", locationId),
    ),
  )
  const failed = results.find((r) => r.error)
  if (failed?.error) return dbError(failed.error)
  return done([SETUP_PATH, "/admin/inventory/stock"])
}

export async function deleteStorageArea(input: unknown): Promise<Result> {
  const session = await managerSession()
  if (!session) return DENIED
  const parsed = z.object({ id: z.string().uuid() }).safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const { id } = parsed.data

  // Deleting would blank the area on stock, count, and receipt history, so areas with history are kept.
  const historyTables = ["stock_movements", "inventory_count_entries", "inventory_count_lines", "po_receipt_lines"] as const
  const checks = await Promise.all(
    historyTables.map((t) => session.supabase.from(t).select("area_id", { count: "exact", head: true }).eq("area_id", id)),
  )
  const failed = checks.find((c) => c.error)
  if (failed?.error) return dbError(failed.error)
  if (checks.some((c) => (c.count ?? 0) > 0)) {
    return {
      ok: false,
      error: "This area has stock, count, or receiving history, so it can't be deleted. Turn off Active to hide it instead.",
    }
  }

  const { data, error } = await session.supabase.from("storage_areas").delete().eq("id", id).select("id")
  if (error) return dbError(error)
  if (!data?.length) return { ok: false, error: "That storage area no longer exists." }
  return done([SETUP_PATH, "/admin/inventory/stock"])
}

/* ---------- Item setup ---------- */

const optionalDays = z.number().int().min(0).max(3650).nullable()

const itemSetupSchema = z
  .object({
    productId: z.string().uuid(),
    categoryId: z.number().int().positive(),
    subcategoryId: z.number().int().positive().nullable(),
    itemKind: z.enum(ITEM_KINDS),
    baseUnit: z.enum(BASE_UNITS as [string, ...string[]]),
    countMethod: z.enum(["units", "packs", "partial", "weight", "volume", "keg"]),
    countUnitId: z.string().uuid().nullable(),
    countFrequency: z.enum(FREQUENCIES).nullable(),
    isPerishable: z.boolean(),
    trackReceivedDate: z.boolean(),
    trackOpenedDate: z.boolean(),
    trackExpiryDate: z.boolean(),
    shelfLifeDaysAfterReceipt: optionalDays,
    shelfLifeDaysAfterOpening: optionalDays,
    expiryWarningDays: z.number().int().min(0).max(365),
    barcode: z
      .string()
      .trim()
      .max(64)
      .nullable()
      .transform((b) => (b ? b : null))
      .refine((b) => b === null || /^[A-Za-z0-9-]{4,64}$/.test(b), "Barcodes use 4–64 letters, numbers, or dashes."),
    gramsPerMl: z.number().finite().positive("Density must be more than zero.").max(25, "That density is too high.").nullable().default(null),
  })
  .refine((v) => v.itemKind === "consumable" || !v.isPerishable, {
    message: "Reusable items can't be perishable.",
  })

export async function saveItemSetup(input: unknown): Promise<Result> {
  const session = await managerSession()
  if (!session) return DENIED
  const parsed = itemSetupSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const v = parsed.data
  const db = session.supabase

  const { data: current } = await db.from("products").select("id, base_unit").eq("id", v.productId).maybeSingle()
  if (!current) return { ok: false, error: "Item not found." }

  if (v.subcategoryId) {
    const { data: sub } = await db
      .from("inventory_subcategories")
      .select("id")
      .eq("id", v.subcategoryId)
      .eq("category_id", v.categoryId)
      .maybeSingle()
    if (!sub) return { ok: false, error: "That subcategory belongs to a different category." }
  }
  if (v.countUnitId) {
    const { data: unit } = await db
      .from("item_units")
      .select("id")
      .eq("id", v.countUnitId)
      .eq("product_id", v.productId)
      .maybeSingle()
    if (!unit) return { ok: false, error: "Choose one of this item's units for counting." }
  }
  // Ledger quantities are stored in the base unit, so changing it would rescale history.
  if (current.base_unit !== v.baseUnit) {
    const { count } = await db
      .from("stock_movements")
      .select("id", { count: "exact", head: true })
      .eq("product_id", v.productId)
    if ((count ?? 0) > 0) {
      return { ok: false, error: "This item already has stock history, so its base unit can't change." }
    }
  }

  const perishable = v.isPerishable
  const { error } = await db
    .from("products")
    .update({
      category_id: v.categoryId,
      subcategory_id: v.subcategoryId,
      item_kind: v.itemKind,
      base_unit: v.baseUnit,
      count_method: v.countMethod,
      count_unit_id: v.countUnitId,
      count_frequency: v.countFrequency,
      is_perishable: perishable,
      track_received_date: perishable && v.trackReceivedDate,
      track_opened_date: perishable && v.trackOpenedDate,
      track_expiry_date: perishable && v.trackExpiryDate,
      shelf_life_days_after_receipt: perishable ? v.shelfLifeDaysAfterReceipt : null,
      shelf_life_days_after_opening: perishable ? v.shelfLifeDaysAfterOpening : null,
      expiry_warning_days: v.expiryWarningDays,
      barcode: v.barcode,
      grams_per_ml: dimensionOf(v.baseUnit as BaseUnit) === "count" ? null : v.gramsPerMl,
      updated_at: new Date().toISOString(),
    })
    .eq("id", v.productId)
  if (error) {
    if (error.code === "23505") return { ok: false, error: "Another item already uses that barcode." }
    return dbError(error)
  }
  return done([`/admin/inventory/products/${v.productId}`, "/admin/inventory/products", "/admin/inventory/stock"])
}

const positive = z.number().finite().positive().max(10_000_000)

const unitSchema = z
  .object({
    id: z.string().uuid().nullable(),
    productId: z.string().uuid(),
    name: name(40),
    factor: positive,
    isPurchaseUnit: z.boolean(),
    isCountUnit: z.boolean(),
    weightUnit: z.enum(WEIGHT_UNITS).nullable(),
    tareWeight: z.number().finite().min(0).max(10_000_000).nullable(),
    fullWeight: positive.nullable(),
    sortOrder,
  })
  .refine((u) => (u.tareWeight === null && u.fullWeight === null) || u.weightUnit !== null, {
    message: "Choose the scale unit for the tare and full weights.",
  })
  .refine((u) => u.tareWeight === null || u.fullWeight === null || u.fullWeight > u.tareWeight, {
    message: "Full weight must be more than the empty (tare) weight.",
  })

export async function saveItemUnit(input: unknown): Promise<Result> {
  const session = await managerSession()
  if (!session) return DENIED
  const parsed = unitSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const v = parsed.data
  if (v.id && !v.isPurchaseUnit) {
    const blocked = await wouldRemoveLastPurchaseUnit(session, v.productId, v.id)
    if (blocked) return { ok: false, error: blocked }
  }
  const row = {
    name: v.name,
    factor: v.factor,
    is_purchase_unit: v.isPurchaseUnit,
    is_count_unit: v.isCountUnit,
    weight_unit: v.weightUnit,
    tare_weight: v.tareWeight,
    full_weight: v.fullWeight,
    sort_order: v.sortOrder,
    updated_at: new Date().toISOString(),
  }
  const query = v.id
    ? session.supabase
        .from("item_units")
        .update(row)
        .eq("id", v.id)
        .eq("product_id", v.productId)
        .select("id")
        .single()
    : session.supabase
        .from("item_units")
        .insert({ ...row, product_id: v.productId })
        .select("id")
        .single()
  const { data, error } = await query
  if (error) return dbError(error)
  return done([`/admin/inventory/products/${v.productId}`], data.id)
}

/**
 * Invoice costs for weight and volume items are converted with the "Buy in" pack.
 * Returns an error message if this change would leave such an item without one.
 */
async function wouldRemoveLastPurchaseUnit(session: AdminSession, productId: string, unitId: string): Promise<string | null> {
  const [{ data: product }, { data: buyUnits }] = await Promise.all([
    session.supabase.from("products").select("base_unit").eq("id", productId).maybeSingle(),
    session.supabase.from("item_units").select("id").eq("product_id", productId).eq("is_purchase_unit", true),
  ])
  if (!product || product.base_unit === "each") return null
  const ids = (buyUnits ?? []).map((u) => u.id as string)
  if (ids.length === 1 && ids[0] === unitId) {
    return "Weight and volume items need a pack marked \"Buy in\" so invoice prices convert correctly. Mark another pack first."
  }
  return null
}

const removeUnitSchema = z.object({ id: z.string().uuid(), productId: z.string().uuid() })

export async function deleteItemUnit(input: unknown): Promise<Result> {
  const session = await managerSession()
  if (!session) return DENIED
  const parsed = removeUnitSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const { id, productId } = parsed.data
  const { data: product } = await session.supabase
    .from("products")
    .select("count_unit_id")
    .eq("id", productId)
    .maybeSingle()
  if (product?.count_unit_id === id) {
    return { ok: false, error: "This is the item's default count unit. Choose another one first." }
  }
  const blocked = await wouldRemoveLastPurchaseUnit(session, productId, id)
  if (blocked) return { ok: false, error: blocked }
  const { error } = await session.supabase.from("item_units").delete().eq("id", id).eq("product_id", productId)
  if (error) return dbError(error)
  return done([`/admin/inventory/products/${productId}`])
}

const itemAreaSchema = z.object({
  productId: z.string().uuid(),
  areaId: z.string().uuid(),
  shelfOrder: sortOrder,
  stationTargetBase: z.number().finite().min(0).max(10_000_000).nullable(),
})

export async function saveItemArea(input: unknown): Promise<Result> {
  const session = await managerSession()
  if (!session) return DENIED
  const parsed = itemAreaSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const v = parsed.data
  const { error } = await session.supabase.from("item_storage_areas").upsert(
    {
      product_id: v.productId,
      area_id: v.areaId,
      shelf_order: v.shelfOrder,
      station_target_base: v.stationTargetBase,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "product_id,area_id" },
  )
  if (error) return dbError(error)
  return done([`/admin/inventory/products/${v.productId}`])
}

const removeAreaSchema = z.object({ productId: z.string().uuid(), areaId: z.string().uuid() })

export async function removeItemArea(input: unknown): Promise<Result> {
  const session = await managerSession()
  if (!session) return DENIED
  const parsed = removeAreaSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const { productId, areaId } = parsed.data
  const { error } = await session.supabase
    .from("item_storage_areas")
    .delete()
    .eq("product_id", productId)
    .eq("area_id", areaId)
  if (error) return dbError(error)
  return done([`/admin/inventory/products/${productId}`])
}
