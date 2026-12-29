import Link from "next/link"
import { requireAdmin } from "@/lib/admin/guard"
import { FINANCE_VIEW } from "@/lib/admin/permissions"
import { AdminShell } from "@/components/admin/admin-shell"
import { InventoryHeader } from "@/components/admin/inventory/inventory-subnav"
import { InvoiceStatusBadge, PaymentStatusBadge } from "@/components/admin/inventory/status-badge"
import { InvoiceUploadDialog } from "@/components/admin/inventory/invoice-upload-dialog"
import { InvoiceManualDialog } from "@/components/admin/inventory/invoice-manual-dialog"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatCountDate, formatDate } from "@/lib/inventory/format"
import { formatMoney, num, type InvoiceStatus, type PaymentStatus } from "@/lib/inventory/invoices"

export const metadata = {
  title: "Invoices | Admin",
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

type OrderRef = { id: string; order_number: number }

function one<T>(value: T | T[] | null | undefined): T | null {
  return (Array.isArray(value) ? value[0] : value) ?? null
}

export default async function InvoicesPage() {
  const { email, supabase } = await requireAdmin(FINANCE_VIEW)

  const [{ data: invoices }, { data: vendors }] = await Promise.all([
    supabase
      .from("invoices")
      .select(
        "id, status, payment_status, invoice_number, invoice_date, due_date, total, amount_paid, voided_at, file_name, created_at, purchase_order_id, vendors(name), purchase_orders(id, order_number), invoice_purchase_orders(purchase_orders(id, order_number))",
      )
      .order("created_at", { ascending: false })
      .limit(200),
    supabase.from("vendors").select("id, name").order("name"),
  ])

  const today = new Date().toISOString().slice(0, 10)
  const rows = (invoices ?? []).map((i) => {
    const linked = (i.invoice_purchase_orders ?? [])
      .map((l) => one(l.purchase_orders as OrderRef | OrderRef[] | null))
      .filter((o): o is OrderRef => o !== null)
    const legacy = one(i.purchase_orders as OrderRef | OrderRef[] | null)
    const orders = linked.length ? linked : legacy ? [legacy] : []
    const payment = (i.voided_at ? "void" : (i.payment_status ?? "unpaid")) as PaymentStatus
    const total = num(i.total)
    const paid = num(i.amount_paid) ?? 0
    return {
      id: i.id,
      status: i.status as InvoiceStatus,
      payment,
      overdue: payment !== "paid" && payment !== "void" && !!i.due_date && i.due_date < today,
      invoice_number: i.invoice_number,
      invoice_date: i.invoice_date,
      due_date: i.due_date,
      file_name: i.file_name,
      created_at: i.created_at,
      total,
      balance: total !== null && payment !== "void" ? Math.max(0, total - paid) : null,
      voided: !!i.voided_at,
      vendor: one(i.vendors as { name: string } | { name: string }[] | null)?.name ?? "—",
      orders: orders.sort((a, b) => a.order_number - b.order_number),
    }
  })

  const waiting = rows.filter((r) => !r.voided && (r.status === "needs_review" || r.status === "failed" || r.status === "disputed")).length
  const owed = rows.filter((r) => r.status === "approved" && r.balance && r.balance > 0)
  const owedTotal = owed.reduce((sum, r) => sum + (r.balance ?? 0), 0)
  const overdueCount = rows.filter((r) => r.overdue).length
  const vendorOptions = (vendors ?? []) as { id: string; name: string }[]

  const summary = [
    waiting ? `${waiting} waiting for review` : null,
    owed.length ? `${formatMoney(owedTotal)} owed on ${owed.length} approved invoice${owed.length === 1 ? "" : "s"}` : null,
    overdueCount ? `${overdueCount} overdue` : null,
  ].filter(Boolean)

  return (
    <AdminShell email={email}>
      <InventoryHeader
        title="Invoices"
        description={
          summary.length
            ? `${summary.join(" · ")}.`
            : "Upload or enter invoices from an order to compare them with what was received, or here for purchases without an order."
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <InvoiceManualDialog vendors={vendorOptions} triggerLabel="Enter by hand" />
            <InvoiceUploadDialog orderId={null} vendors={vendorOptions} triggerLabel="Upload without order" />
          </div>
        }
      />
      <div className="overflow-x-auto rounded-lg border border-border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Vendor</TableHead>
              <TableHead>Invoice</TableHead>
              <TableHead>Orders</TableHead>
              <TableHead className="text-right">Total</TableHead>
              <TableHead className="text-right">Balance</TableHead>
              <TableHead>Review</TableHead>
              <TableHead>Payment</TableHead>
              <TableHead>Added</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={8} className="py-8 text-center text-muted-foreground">
                  No invoices yet.
                </TableCell>
              </TableRow>
            ) : (
              rows.map((r) => (
                <TableRow key={r.id} className={r.voided ? "text-muted-foreground" : undefined}>
                  <TableCell className="font-medium">
                    <Link href={`/admin/inventory/invoices/${r.id}`} className="text-foreground underline-offset-4 hover:underline">
                      {r.vendor}
                    </Link>
                  </TableCell>
                  <TableCell>
                    {r.invoice_number ? `#${r.invoice_number}` : <span className="text-muted-foreground">{r.file_name ?? "No number"}</span>}
                    {r.invoice_date ? (
                      <span className="block text-xs text-muted-foreground">{formatCountDate(r.invoice_date)}</span>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    {r.orders.length ? (
                      <div className="flex flex-wrap gap-x-2">
                        {r.orders.map((o) => (
                          <Link
                            key={o.id}
                            href={`/admin/inventory/orders/${o.id}`}
                            className="text-foreground underline-offset-4 hover:underline"
                          >
                            #{o.order_number}
                          </Link>
                        ))}
                      </div>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{formatMoney(r.total)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {r.balance === null ? <span className="text-muted-foreground">—</span> : formatMoney(r.balance)}
                  </TableCell>
                  <TableCell>
                    <InvoiceStatusBadge status={r.status} />
                  </TableCell>
                  <TableCell>
                    <PaymentStatusBadge status={r.payment} overdue={r.overdue} />
                    {r.due_date && r.payment !== "paid" && r.payment !== "void" ? (
                      <span className="block text-xs text-muted-foreground">Due {formatCountDate(r.due_date)}</span>
                    ) : null}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground">{formatDate(r.created_at)}</TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </AdminShell>
  )
}
