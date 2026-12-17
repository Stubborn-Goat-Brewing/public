import type { SupabaseClient } from "@supabase/supabase-js"
import type { OrderInvoiceRow } from "@/components/admin/inventory/order-invoices"
import type { AttachableInvoice } from "@/components/admin/inventory/invoice-attach-dialog"
import { num, type InvoiceStatus } from "@/lib/inventory/invoices"

const INVOICE_COLUMNS = "id, status, invoice_number, invoice_date, total, file_name, created_at, voided_at, vendors(name)"

type Row = {
  id: string
  status: string
  invoice_number: string | null
  invoice_date: string | null
  total: unknown
  file_name: string | null
  created_at: string
  voided_at: string | null
  vendors: { name: string } | { name: string }[] | null
}

function one<T>(value: T | T[] | null | undefined): T | null {
  return (Array.isArray(value) ? value[0] : value) ?? null
}

/**
 * Invoices on a purchase order (linked through invoice_purchase_orders, plus any older
 * single-order link), and unapproved invoices from the order's suppliers that can be attached.
 */
export async function loadOrderInvoices(
  supabase: SupabaseClient,
  orderId: string,
  vendorIds: string[],
): Promise<{ invoices: OrderInvoiceRow[]; attachable: AttachableInvoice[] }> {
  const [{ data: linkRows }, { data: legacyRows }, { data: candidateRows }] = await Promise.all([
    supabase.from("invoice_purchase_orders").select(`invoices(${INVOICE_COLUMNS})`).eq("purchase_order_id", orderId),
    supabase.from("invoices").select(INVOICE_COLUMNS).eq("purchase_order_id", orderId),
    vendorIds.length
      ? supabase
          .from("invoices")
          .select(`${INVOICE_COLUMNS}, invoice_purchase_orders(purchase_order_id, purchase_orders(order_number))`)
          .in("vendor_id", vendorIds)
          .is("voided_at", null)
          .in("status", ["needs_review", "disputed", "failed"])
          .order("created_at", { ascending: false })
          .limit(40)
      : Promise.resolve({ data: [] }),
  ])

  const byId = new Map<string, Row>()
  for (const link of linkRows ?? []) {
    const inv = one((link as { invoices: Row | Row[] | null }).invoices)
    if (inv) byId.set(inv.id, inv)
  }
  for (const inv of (legacyRows ?? []) as Row[]) byId.set(inv.id, inv)

  const invoices: OrderInvoiceRow[] = [...byId.values()]
    .filter((i) => !i.voided_at)
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .map((i) => ({
      id: i.id,
      status: i.status as InvoiceStatus,
      invoice_number: i.invoice_number,
      invoice_date: i.invoice_date,
      total: num(i.total),
      file_name: i.file_name,
      vendor_name: one(i.vendors)?.name ?? "Vendor",
    }))

  const attachable: AttachableInvoice[] = (
    (candidateRows ?? []) as (Row & {
      invoice_purchase_orders: { purchase_order_id: string; purchase_orders: { order_number: number } | { order_number: number }[] | null }[] | null
    })[]
  )
    .filter((i) => !byId.has(i.id))
    .map((i) => ({
      id: i.id,
      vendor_name: one(i.vendors)?.name ?? "Vendor",
      invoice_number: i.invoice_number,
      invoice_date: i.invoice_date,
      total: num(i.total),
      order_numbers: (i.invoice_purchase_orders ?? [])
        .map((l) => one(l.purchase_orders)?.order_number)
        .filter((n): n is number => typeof n === "number")
        .sort((a, b) => a - b),
    }))

  return { invoices, attachable }
}
