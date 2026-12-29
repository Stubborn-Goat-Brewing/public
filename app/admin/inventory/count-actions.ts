"use server"

import { revalidatePath } from "next/cache"
import { after } from "next/server"
import { notifyCountFinalized } from "@/lib/inventory/notifications"
import { z } from "zod"
import { getAdminSession } from "@/lib/admin/guard"
import { hasAny } from "@/lib/admin/permissions"
import { BASE_UNITS, entryToBase, isBaseUnit, UnitConversionError, type BaseUnit, type CountEntry } from "@/lib/inventory/units"

type Result = { ok: boolean; error?: string; id?: string; version?: number; qtyBase?: number | null; conflict?: boolean }

export interface ReviewRow {
  product_id: string
  lines_total: number
  lines_counted: number
  counted: number | null
  expected: number | null
  variance: number | null
  flagged: boolean
}

const UNAUTHORIZED = { ok: false, error: "You do not have permission to do that, or your session expired." } as const
const uuid = z.string().uuid()
const qty = z.number().finite().min(0).max(100_000_000)
const unitName = z.string().min(1).max(60)
const baseUnit = z.enum(BASE_UNITS as [BaseUnit, ...BaseUnit[]])

const entrySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("zero") }),
  z.object({ kind: z.literal("units"), qty }),
  z.object({
    kind: z.literal("packs"),
    packs: z.array(z.object({ unitName, qty })).max(10),
    loose: qty.optional(),
  }),
  z.object({ kind: z.literal("partial"), unitName, sealed: qty, partial: z.number().min(0).max(1).optional() }),
  z.object({
    kind: z.literal("weight"),
    unitName: unitName.optional(),
    sealed: qty.optional(),
    grossWeight: qty.optional(),
    weightUnit: baseUnit,
  }),
  z.object({ kind: z.literal("volume"), qty, unit: baseUnit }),
])

function invalid(parsed: { error: z.ZodError }) {
  return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input." }
}

function revalidate(countId?: string) {
  revalidatePath("/admin/inventory", "layout")
  if (countId) revalidatePath(`/admin/inventory/counts/${countId}`)
}

export async function startCountV2(input: unknown): Promise<Result> {
  const parsed = z
    .object({
      locationId: z.number().int().positive(),
      areaIds: z.array(uuid).max(50).default([]),
      categoryIds: z.array(z.number().int().positive()).max(50).default([]),
    })
    .safeParse(input)
  if (!parsed.success) return invalid(parsed)
  const session = await getAdminSession()
  if (!session) return UNAUTHORIZED
  const { areaIds, categoryIds, locationId } = parsed.data
  const partial = areaIds.length > 0 || categoryIds.length > 0
  const { data, error } = await session.supabase.rpc("start_count_v2", {
    p_location_id: locationId,
    p_scope: partial ? "partial" : "full",
    p_area_ids: areaIds.length ? areaIds : null,
    p_category_ids: categoryIds.length ? categoryIds : null,
  })
  if (error) return { ok: false, error: error.message }
  revalidate()
  return { ok: true, id: data as string }
}

/**
 * The base quantity is recomputed here from the item's own units, so the client
 * total is only a preview and cannot be used to store an arbitrary number.
 */
export async function saveCountLineV2(input: unknown): Promise<Result> {
  const parsed = z
    .object({ lineId: uuid, entry: entrySchema.nullable(), expectedVersion: z.number().int().min(0) })
    .safeParse(input)
  if (!parsed.success) return invalid(parsed)
  const session = await getAdminSession()
  if (!session) return UNAUTHORIZED
  const { supabase } = session
  const { lineId, entry, expectedVersion } = parsed.data

  let qtyBase: number | null = null
  if (entry) {
    const { data: line, error } = await supabase
      .from("inventory_count_lines")
      .select("product_id, products!inventory_count_lines_product_id_fkey(base_unit, item_units!item_units_product_id_fkey(name, factor, tare_weight, full_weight, weight_unit))")
      .eq("id", lineId)
      .maybeSingle()
    if (error || !line) return { ok: false, error: "Count line not found." }
    const product = (Array.isArray(line.products) ? line.products[0] : line.products) as {
      base_unit: string
      item_units: { name: string; factor: number; tare_weight: number | null; full_weight: number | null; weight_unit: string | null }[]
    } | null
    if (!product || !isBaseUnit(product.base_unit)) return { ok: false, error: "This item has no base unit set up." }
    try {
      qtyBase = entryToBase(entry as CountEntry, {
        baseUnit: product.base_unit,
        units: (product.item_units ?? []).map((u) => ({
          name: u.name,
          factor: Number(u.factor),
          tareWeight: u.tare_weight === null ? null : Number(u.tare_weight),
          fullWeight: u.full_weight === null ? null : Number(u.full_weight),
          weightUnit: u.weight_unit && isBaseUnit(u.weight_unit) ? u.weight_unit : null,
        })),
      })
    } catch (e) {
      if (e instanceof UnitConversionError) return { ok: false, error: e.message }
      throw e
    }
  }

  const { data, error } = await supabase.rpc("save_count_line_v2", {
    p_line_id: lineId,
    p_qty_base: qtyBase,
    p_entry: entry,
    p_expected_version: expectedVersion,
  })
  if (error) return { ok: false, error: error.message, conflict: error.code === "40001" }
  return { ok: true, version: data as number, qtyBase }
}

export async function setCountCutoff(input: unknown): Promise<Result> {
  const parsed = z.object({ countId: uuid, cutoff: z.string().datetime({ offset: true }) }).safeParse(input)
  if (!parsed.success) return invalid(parsed)
  const session = await getAdminSession()
  if (!session) return UNAUTHORIZED
  const { error } = await session.supabase.rpc("set_count_cutoff", {
    p_count_id: parsed.data.countId,
    p_cutoff: parsed.data.cutoff,
  })
  if (error) return { ok: false, error: error.message }
  revalidate(parsed.data.countId)
  return { ok: true }
}

export async function getCountReview(countId: unknown): Promise<{ ok: boolean; error?: string; rows?: ReviewRow[] }> {
  const parsed = uuid.safeParse(countId)
  if (!parsed.success) return invalid(parsed)
  const session = await getAdminSession()
  if (!session) return UNAUTHORIZED
  const { data, error } = await session.supabase.rpc("count_review", { p_count_id: parsed.data })
  if (error) return { ok: false, error: error.message }
  return {
    ok: true,
    rows: ((data ?? []) as ReviewRow[]).map((r) => ({
      ...r,
      counted: r.counted === null ? null : Number(r.counted),
      expected: r.expected === null ? null : Number(r.expected),
      variance: r.variance === null ? null : Number(r.variance),
    })),
  }
}

export async function finalizeCountV2(input: unknown): Promise<Result & { adjustments?: number }> {
  const parsed = z
    .object({ countId: uuid, note: z.string().max(1000).nullable().optional() })
    .safeParse(input)
  if (!parsed.success) return invalid(parsed)
  const session = await getAdminSession()
  if (!session) return UNAUTHORIZED
  const { data, error } = await session.supabase.rpc("finalize_count", {
    p_count_id: parsed.data.countId,
    p_note: parsed.data.note?.trim() || null,
  })
  if (error) return { ok: false, error: error.message }
  revalidate(parsed.data.countId)
  after(() => notifyCountFinalized(session.supabase, parsed.data.countId))
  return { ok: true, adjustments: (data as { adjustments: number } | null)?.adjustments ?? 0 }
}

export async function reopenCount(countId: unknown): Promise<Result & { adjustmentsRemoved?: number }> {
  const session = await getAdminSession()
  if (!session || !hasAny(session.permissions, "inventory.manage")) return UNAUTHORIZED
  const parsed = uuid.safeParse(countId)
  if (!parsed.success) return invalid(parsed)
  const { data, error } = await session.supabase.rpc("reopen_count", { p_count_id: parsed.data })
  if (error) return { ok: false, error: error.message }
  revalidate(parsed.data)
  revalidatePath("/admin/inventory/checklists")
  return { ok: true, adjustmentsRemoved: (data as { adjustments_removed: number } | null)?.adjustments_removed ?? 0 }
}

export async function deleteCount(countId: unknown): Promise<Result> {
  const session = await getAdminSession()
  if (!session || !hasAny(session.permissions, "inventory.manage")) return UNAUTHORIZED
  const parsed = uuid.safeParse(countId)
  if (!parsed.success) return invalid(parsed)
  const { error } = await session.supabase.rpc("delete_count", { p_count_id: parsed.data })
  if (error) return { ok: false, error: error.message }
  revalidatePath("/admin/inventory", "layout")
  return { ok: true }
}
