"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { getAdminSession } from "@/lib/admin/guard"

/**
 * Per-supplier ordering and receiving. Permission, status, and quantity rules
 * are enforced by security-definer RPCs; these actions validate shape only.
 */
export type OrderActionResult<T = undefined> = { ok: boolean; error?: string; data?: T }

const UNAUTHORIZED: OrderActionResult<never> = {
  ok: false,
  error: "You do not have permission to do that, or your session expired.",
}

const uuid = z.string().uuid()
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Keep it under ${max} characters.`)
    .nullable()
    .optional()
    .transform((v) => (v ? v : null))

function invalid(error: z.ZodError): OrderActionResult<never> {
  return { ok: false, error: error.issues[0]?.message ?? "Invalid input." }
}

async function callRpc<T>(fn: string, args: Record<string, unknown>): Promise<OrderActionResult<T>> {
  const session = await getAdminSession("orders.manage")
  if (!session) return UNAUTHORIZED
  const { data, error } = await session.supabase.rpc(fn, args)
  if (error) return { ok: false, error: error.message }
  revalidatePath("/admin/inventory", "layout")
  return { ok: true, data: data as T }
}

const createSchema = z.object({
  locationId: z.number().int().positive(),
  lines: z
    .array(
      z.object({
        productId: uuid,
        vendorId: uuid,
        units: z.number().finite().positive("Enter a quantity greater than zero.").max(100_000),
        unitId: uuid.nullable(),
      }),
    )
    .min(1, "Choose at least one item.")
    .max(500),
})

export async function createOrdersFromSuggestions(input: unknown) {
  const parsed = createSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const { locationId, lines } = parsed.data
  return callRpc<{ id: string; order_number: number }[]>("create_orders_from_suggestions", {
    p_location: locationId,
    p_lines: lines.map((l) => ({ product_id: l.productId, vendor_id: l.vendorId, units: l.units, unit_id: l.unitId })),
  })
}

const draftLineSchema = z.object({
  poId: uuid,
  productId: uuid,
  units: z.number().finite().min(0).max(100_000),
  unitId: uuid.nullable(),
})

export async function setPoDraftLine(input: unknown) {
  const parsed = draftLineSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const v = parsed.data
  return callRpc("set_po_draft_line", { p_po_id: v.poId, p_product_id: v.productId, p_units: v.units, p_unit_id: v.unitId })
}

export async function placeOrder(input: unknown) {
  const parsed = z.object({ poId: uuid }).safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  return callRpc("place_order", { p_po_id: parsed.data.poId })
}

export async function cancelOrder(input: unknown) {
  const parsed = z.object({ poId: uuid, reason: optionalText(300) }).safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  return callRpc("cancel_order", { p_po_id: parsed.data.poId, p_reason: parsed.data.reason })
}

export async function closeLineShort(input: unknown) {
  const parsed = z
    .object({ lineId: uuid, reason: z.string().trim().min(1, "Give a reason.").max(300) })
    .safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  return callRpc("close_line_short", { p_line_id: parsed.data.lineId, p_reason: parsed.data.reason })
}

const receiptSchema = z.object({
  poId: uuid,
  idempotencyKey: uuid,
  notes: optionalText(1000),
  receivedAt: z
    .string()
    .datetime({ offset: true })
    .refine((v) => new Date(v).getTime() <= Date.now() + 5 * 60_000, "Arrival time can't be in the future.")
    .refine((v) => new Date(v).getTime() >= Date.now() - 60 * 86_400_000, "Arrival time must be within the last 60 days.")
    .nullable()
    .optional(),
  lines: z
    .array(
      z.object({
        lineId: uuid.nullable(),
        productId: uuid,
        qtyBase: z.number().finite().positive("Enter a received quantity greater than zero.").max(10_000_000),
        condition: z.enum(["usable", "damaged", "quarantined"]),
        unitCost: z.number().finite().min(0).max(100_000).nullable(),
        isSubstitute: z.boolean(),
        areaId: uuid.nullable(),
        expiresOn: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid expiry date.")
          .nullable(),
        notes: optionalText(500),
      }),
    )
    .min(1, "Enter at least one received item.")
    .max(200),
})

export async function recordReceipt(input: unknown) {
  const parsed = receiptSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const v = parsed.data
  return callRpc<string>("record_receipt", {
    p_po_id: v.poId,
    p_idempotency_key: v.idempotencyKey,
    p_notes: v.notes,
    p_received_at: v.receivedAt ?? null,
    p_lines: v.lines.map((l) => ({
      line_id: l.lineId,
      product_id: l.productId,
      qty_base: l.qtyBase,
      condition: l.condition,
      unit_cost: l.unitCost,
      is_substitute: l.isSubstitute,
      area_id: l.areaId,
      expires_on: l.expiresOn,
      notes: l.notes,
    })),
  })
}
