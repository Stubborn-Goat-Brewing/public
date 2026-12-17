"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { getAdminSession } from "@/lib/admin/guard"
import { INVOICE_FILE_TYPES, INVOICE_MAX_BYTES } from "@/lib/inventory/invoices"

type Result = { ok: boolean; error?: string; id?: string }
type UploadResult = Result & { path?: string; token?: string }

const UNAUTHORIZED: Result = { ok: false, error: "You do not have permission to do that, or your session expired." }
const uuid = z.string().uuid()
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a valid date.")
const mime = z.enum(["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"], {
  error: "Attach a PDF or a photo (JPEG, PNG, WebP, or HEIC).",
})

function invalid(error: z.ZodError): Result {
  return { ok: false, error: error.issues[0]?.message ?? "Invalid input." }
}

function revalidate() {
  revalidatePath("/admin/inventory", "layout")
}

export async function startInvoiceFileUpload(input: unknown): Promise<UploadResult> {
  const parsed = z
    .object({
      invoiceId: uuid,
      fileSize: z.number().int().positive().max(INVOICE_MAX_BYTES, "Files must be 20 MB or smaller."),
      mime,
    })
    .safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const session = await getAdminSession("orders.manage")
  if (!session) return UNAUTHORIZED
  const { supabase } = session

  const { data: invoice } = await supabase
    .from("invoices")
    .select("id, status, voided_at")
    .eq("id", parsed.data.invoiceId)
    .maybeSingle()
  if (!invoice) return { ok: false, error: "Invoice not found." }
  if (invoice.voided_at) return { ok: false, error: "This invoice was voided." }

  const { count } = await supabase
    .from("invoice_files")
    .select("id", { count: "exact", head: true })
    .eq("invoice_id", invoice.id)
  if ((count ?? 0) >= 20) return { ok: false, error: "An invoice can have at most 20 files." }

  const path = `${invoice.id}/${crypto.randomUUID()}.${INVOICE_FILE_TYPES[parsed.data.mime]}`
  const { data: signed, error } = await supabase.storage.from("invoices").createSignedUploadUrl(path)
  if (error || !signed) return { ok: false, error: "Couldn't start the upload." }
  return { ok: true, path: signed.path, token: signed.token }
}

export async function finishInvoiceFileUpload(input: unknown): Promise<Result> {
  const parsed = z
    .object({
      invoiceId: uuid,
      path: z.string().max(200),
      name: z.string().trim().min(1).max(200),
      size: z.number().int().positive().max(INVOICE_MAX_BYTES),
      mime,
      sha256: z
        .string()
        .regex(/^[0-9a-f]{64}$/)
        .nullable(),
    })
    .safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const d = parsed.data
  if (!d.path.startsWith(`${d.invoiceId}/`)) return { ok: false, error: "Invalid file path." }

  const session = await getAdminSession("orders.manage")
  if (!session) return UNAUTHORIZED
  const { data, error } = await session.supabase.rpc("add_invoice_file", {
    p_invoice_id: d.invoiceId,
    p_path: d.path,
    p_name: d.name,
    p_size: d.size,
    p_mime: d.mime,
    p_sha256: d.sha256,
  })
  if (error) {
    await session.supabase.storage.from("invoices").remove([d.path])
    return { ok: false, error: error.message }
  }
  revalidate()
  return { ok: true, id: data as string }
}

export async function removeInvoiceFile(fileId: unknown): Promise<Result> {
  const parsed = uuid.safeParse(fileId)
  if (!parsed.success) return { ok: false, error: "File not found." }
  const session = await getAdminSession("orders.manage")
  if (!session) return UNAUTHORIZED
  const { data: path, error } = await session.supabase.rpc("remove_invoice_file", { p_file_id: parsed.data })
  if (error) return { ok: false, error: error.message }
  if (typeof path === "string") await session.supabase.storage.from("invoices").remove([path])
  revalidate()
  return { ok: true }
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
  const session = await getAdminSession("orders.manage")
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
