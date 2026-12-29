"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { getAdminSession } from "@/lib/admin/guard"
import type { Permission } from "@/lib/admin/permissions"
import { PAYMENT_METHODS } from "@/lib/inventory/invoices"

type Result = { ok: boolean; error?: string }

const UNAUTHORIZED: Result = { ok: false, error: "You do not have permission to do that, or your session expired." }
const uuid = z.string().uuid()
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a valid date.")
const note = z.string().trim().min(3, "Add a short note (at least 3 characters).").max(1000)
const amount = z.number().min(0).max(1_000_000).nullable()

async function call(permission: Permission, fn: string, args: Record<string, unknown>): Promise<Result> {
  const session = await getAdminSession(permission)
  if (!session) return UNAUTHORIZED
  const { error } = await session.supabase.rpc(fn, args)
  if (error) return { ok: false, error: error.message }
  revalidatePath("/admin/inventory", "layout")
  return { ok: true }
}

function invalid(error: z.ZodError): Result {
  return { ok: false, error: error.issues[0]?.message ?? "Invalid input." }
}

export async function updateInvoiceExtras(input: unknown): Promise<Result> {
  const parsed = z
    .object({
      invoiceId: uuid,
      dueDate: date.nullable(),
      freight: amount,
      credits: amount,
    })
    .safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const d = parsed.data
  return call("invoices.approve", "update_invoice_v2_fields", {
    p_invoice_id: d.invoiceId,
    p_due_date: d.dueDate,
    p_freight: d.freight,
    p_credits: d.credits,
    p_tolerance_pct: null,
    p_tolerance_abs: null,
  })
}

export async function linkInvoiceOrder(input: unknown): Promise<Result> {
  const parsed = z.object({ invoiceId: uuid, orderId: uuid }).safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  return call("invoices.approve", "link_invoice_po", { p_invoice_id: parsed.data.invoiceId, p_po_id: parsed.data.orderId })
}

export async function unlinkInvoiceOrder(input: unknown): Promise<Result> {
  const parsed = z.object({ invoiceId: uuid, orderId: uuid }).safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  return call("invoices.approve", "unlink_invoice_po", { p_invoice_id: parsed.data.invoiceId, p_po_id: parsed.data.orderId })
}

export async function refreshInvoiceFlags(invoiceId: unknown): Promise<Result> {
  const parsed = uuid.safeParse(invoiceId)
  if (!parsed.success) return invalid(parsed.error)
  return call("invoices.approve", "refresh_invoice_flags", { p_invoice_id: parsed.data })
}

export async function resolveInvoiceFlag(input: unknown): Promise<Result> {
  const parsed = z.object({ flagId: uuid, note }).safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  return call("invoices.approve", "resolve_invoice_flag", { p_flag_id: parsed.data.flagId, p_note: parsed.data.note })
}

export async function confirmNotDuplicate(input: unknown): Promise<Result> {
  const parsed = z.object({ flagId: uuid, note }).safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  return call("invoices.approve", "confirm_not_duplicate", { p_flag_id: parsed.data.flagId, p_reason: parsed.data.note })
}

export async function reopenInvoiceFlag(flagId: unknown): Promise<Result> {
  const parsed = uuid.safeParse(flagId)
  if (!parsed.success) return invalid(parsed.error)
  return call("invoices.approve", "reopen_invoice_flag", { p_flag_id: parsed.data })
}

export async function disputeInvoice(input: unknown): Promise<Result> {
  const parsed = z.object({ invoiceId: uuid, reason: note }).safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  return call("invoices.approve", "dispute_invoice", { p_invoice_id: parsed.data.invoiceId, p_reason: parsed.data.reason })
}

export async function endInvoiceDispute(invoiceId: unknown): Promise<Result> {
  const parsed = uuid.safeParse(invoiceId)
  if (!parsed.success) return invalid(parsed.error)
  return call("invoices.approve", "end_invoice_dispute", { p_invoice_id: parsed.data })
}

export async function recordInvoicePayment(input: unknown): Promise<Result> {
  const parsed = z
    .object({
      invoiceId: uuid,
      amount: z
        .number()
        .min(-1_000_000)
        .max(1_000_000)
        .refine((v) => v !== 0, "Enter a payment amount."),
      paidOn: date,
      method: z.enum(PAYMENT_METHODS),
      reference: z.string().trim().max(100).nullable(),
      notes: z.string().trim().max(500).nullable(),
      idempotencyKey: z.string().min(8).max(100),
    })
    .safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const d = parsed.data
  return call("invoices.pay", "record_invoice_payment", {
    p_invoice_id: d.invoiceId,
    p_amount: d.amount,
    p_paid_on: d.paidOn,
    p_method: d.method,
    p_reference: d.reference || null,
    p_notes: d.notes || null,
    p_idempotency_key: d.idempotencyKey,
  })
}

export async function updateInvoicePayment(input: unknown): Promise<Result> {
  const parsed = z
    .object({
      paymentId: uuid,
      amount: z
        .number()
        .min(-1_000_000)
        .max(1_000_000)
        .refine((v) => v !== 0, "Enter a payment amount."),
      paidOn: date,
      method: z.enum(PAYMENT_METHODS),
      reference: z.string().trim().max(100).nullable(),
      notes: z.string().trim().max(500).nullable(),
    })
    .safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const d = parsed.data
  return call("invoices.pay", "update_invoice_payment", {
    p_payment_id: d.paymentId,
    p_amount: d.amount,
    p_paid_on: d.paidOn,
    p_method: d.method,
    p_reference: d.reference || null,
    p_notes: d.notes || null,
  })
}

export async function deleteInvoicePayment(paymentId: unknown): Promise<Result> {
  const parsed = uuid.safeParse(paymentId)
  if (!parsed.success) return invalid(parsed.error)
  return call("invoices.pay", "delete_invoice_payment", { p_payment_id: parsed.data })
}

export async function setInvoiceScheduled(input: unknown): Promise<Result> {
  const parsed = z.object({ invoiceId: uuid, scheduled: z.boolean() }).safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  return call("invoices.pay", "set_invoice_scheduled", {
    p_invoice_id: parsed.data.invoiceId,
    p_scheduled: parsed.data.scheduled,
  })
}

export async function voidInvoice(input: unknown): Promise<Result> {
  const parsed = z.object({ invoiceId: uuid, reason: note }).safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  return call("invoices.pay", "void_invoice", { p_invoice_id: parsed.data.invoiceId, p_reason: parsed.data.reason })
}
