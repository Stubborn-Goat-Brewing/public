"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { getAdminSession } from "@/lib/admin/guard"
import { CONDITIONS, DECREASE_TYPES } from "@/lib/inventory/stock"

/**
 * Stock movements go through security-definer RPCs that check permissions,
 * available balance, and item kind. These actions validate shape only.
 */
type Result = { ok: boolean; error?: string; id?: string }

const UNAUTHORIZED: Result = { ok: false, error: "You do not have permission to do that, or your session expired." }

const uuid = z.string().uuid()
const locationId = z.number().int().positive()
const areaId = uuid.nullable()
const magnitude = z.number().finite().positive("Enter a quantity greater than zero.").max(10_000_000)
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => (v ? v : null))
const idempotencyKey = z.string().uuid()

function invalid(parsed: { error: z.ZodError }): Result {
  return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input." }
}

async function callRpc(fn: string, args: Record<string, unknown>): Promise<Result> {
  const session = await getAdminSession()
  if (!session) return UNAUTHORIZED
  const { data, error } = await session.supabase.rpc(fn, args)
  if (error) return { ok: false, error: error.message }
  revalidatePath("/admin/inventory", "layout")
  return { ok: true, id: typeof data === "string" ? data : undefined }
}

const movementSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.enum(DECREASE_TYPES),
    productId: uuid,
    locationId,
    areaId,
    qtyBase: magnitude,
    condition: z.enum(CONDITIONS).default("usable"),
    reason: text(200),
    notes: text(1000),
    idempotencyKey,
  }),
  z.object({
    type: z.literal("correction"),
    productId: uuid,
    locationId,
    areaId,
    qtyBase: z.number().finite().refine((n) => n !== 0, "Enter a non-zero correction.").refine((n) => Math.abs(n) <= 10_000_000),
    condition: z.enum(CONDITIONS).default("usable"),
    reason: z.string().trim().min(1, "Enter a reason for the correction.").max(200),
    notes: text(1000),
    idempotencyKey,
  }),
])

export async function recordStockMovement(input: unknown): Promise<Result> {
  const parsed = movementSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed)
  const v = parsed.data
  return callRpc("record_stock_movement", {
    p_product_id: v.productId,
    p_location_id: v.locationId,
    p_area_id: v.areaId,
    p_type: v.type,
    p_qty: v.qtyBase,
    p_reason: v.reason,
    p_notes: v.notes,
    p_condition: v.condition,
    p_idempotency_key: v.idempotencyKey,
  })
}

const transferSchema = z.object({
  productId: uuid,
  fromLocationId: locationId,
  fromAreaId: areaId,
  toLocationId: locationId,
  toAreaId: areaId,
  qtyBase: magnitude,
  notes: text(1000),
  idempotencyKey,
})

export async function recordStockTransfer(input: unknown): Promise<Result> {
  const parsed = transferSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed)
  const v = parsed.data
  return callRpc("record_stock_transfer", {
    p_product_id: v.productId,
    p_from_location: v.fromLocationId,
    p_from_area: v.fromAreaId,
    p_to_location: v.toLocationId,
    p_to_area: v.toAreaId,
    p_qty: v.qtyBase,
    p_notes: v.notes,
    p_idempotency_key: v.idempotencyKey,
  })
}

const conditionSchema = z.object({
  productId: uuid,
  locationId,
  areaId,
  from: z.enum(CONDITIONS),
  to: z.enum(CONDITIONS),
  qtyBase: magnitude,
  reason: z.string().trim().min(1, "Enter a reason.").max(200),
  notes: text(1000),
  idempotencyKey,
})

export async function changeStockCondition(input: unknown): Promise<Result> {
  const parsed = conditionSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed)
  const v = parsed.data
  if (v.from === v.to) return { ok: false, error: "Choose a different condition." }
  return callRpc("change_stock_condition", {
    p_product_id: v.productId,
    p_location_id: v.locationId,
    p_area_id: v.areaId,
    p_from: v.from,
    p_to: v.to,
    p_qty: v.qtyBase,
    p_reason: v.reason,
    p_notes: v.notes,
    p_idempotency_key: v.idempotencyKey,
  })
}
