"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { getAdminSession } from "@/lib/admin/guard"

type Result = { ok: boolean; error?: string; id?: string }

const UNAUTHORIZED: Result = { ok: false, error: "You do not have permission to do that, or your session expired." }
const uuid = z.string().uuid()
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a valid date.")

function invalid(error: z.ZodError): Result {
  return { ok: false, error: error.issues[0]?.message ?? "Invalid input." }
}

function revalidate() {
  revalidatePath("/admin/inventory", "layout")
}

export async function createManualInvoice(input: unknown): Promise<Result> {
  const parsed = z
    .object({
      vendorId: uuid,
      invoiceNumber: z.string().trim().min(1, "Enter the invoice number.").max(60),
      invoiceDate: date,
      dueDate: date.nullable(),
      total: z.number().min(-1_000_000).max(1_000_000).nullable(),
      orderIds: z.array(uuid).max(20),
      notes: z.string().trim().max(2000).nullable(),
    })
    .safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const d = parsed.data
  const session = await getAdminSession(["orders.manage", "invoices.approve"])
  if (!session) return UNAUTHORIZED
  const { data, error } = await session.supabase.rpc("create_invoice", {
    p_vendor_id: d.vendorId,
    p_invoice_number: d.invoiceNumber,
    p_invoice_date: d.invoiceDate,
    p_due_date: d.dueDate,
    p_total: d.total,
    p_po_ids: d.orderIds,
    p_notes: d.notes || null,
  })
  if (error || !data) return { ok: false, error: error?.message ?? "Couldn't create the invoice." }
  revalidate()
  return { ok: true, id: data as string }
}
