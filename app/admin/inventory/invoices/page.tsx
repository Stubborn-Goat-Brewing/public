import Link from "next/link"
import { requireAdmin } from "@/lib/admin/guard"
import { AdminShell } from "@/components/admin/admin-shell"
import { InventoryHeader } from "@/components/admin/inventory/inventory-subnav"
import { InvoiceStatusBadge } from "@/components/admin/inventory/status-badge"
import { InvoiceUploadDialog } from "@/components/admin/inventory/invoice-upload-dialog"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatCountDate, formatDate } from "@/lib/inventory/format"
import { formatMoney, num, type InvoiceStatus } from "@/lib/inventory/invoices"

export const metadata = {
  title: "Invoices | Admin",
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

export default async function InvoicesPage() {
  const { email, supabase } = await requireAdmin("orders.manage")

  const [{ data: invoices }, { data: vendors }] = await Promise.all([
    supabase
      .from("invoices")
      .select("id, status, invoice_number, invoice_date, total, file_name, created_at, purchase_order_id, vendors(name), purchase_orders(order_number)")
      .order("created_at", { ascending: false })
      .limit(200),
    supabase.from("vendors").select("id, name").order("name"),
  ])

  const rows = (invoices ?? []).map((i) => ({
    ...i,
    status: i.status as InvoiceStatus,
    vendor: ((Array.isArray(i.vendors) ? i.vendors[0] : i.vendors) as { name: string } | null)?.name ?? "—",
    order: (Array.isArray(i.purchase_orders) ? i.purchase_orders[0] : i.purchase_orders) as { order_number: number } | null,
  }))
  const waiting = rows.filter((r) => r.status === "needs_review" || r.status === "failed").length

  return (
    <AdminShell email={email}>
      <InventoryHeader
        title="Invoices"
        description={
          waiting
            ? `${waiting} invoice${waiting === 1 ? "" : "s"} waiting for review. Upload invoices from an order to compare them with what was received.`
            : "Upload invoices from an order to compare them with what was received, or here for purchases without an order."
        }
        actions={
          <InvoiceUploadDialog
            orderId={null}
            vendors={(vendors ?? []) as { id: string; name: string }[]}
            triggerLabel="Upload without order"
          />
        }
      />
      <div className="overflow-x-auto rounded-lg border border-border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Vendor</TableHead>
              <TableHead>Invoice</TableHead>
              <TableHead>Order</TableHead>
              <TableHead className="text-right">Total</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Uploaded</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">
                  No invoices uploaded yet.
                </TableCell>
              </TableRow>
            ) : (
              rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="font-medium">
                    <Link href={`/admin/inventory/invoices/${r.id}`} className="text-foreground underline-offset-4 hover:underline">
                      {r.vendor}
                    </Link>
                  </TableCell>
                  <TableCell>
                    {r.invoice_number ? `#${r.invoice_number}` : <span className="text-muted-foreground">{r.file_name}</span>}
                    {r.invoice_date ? (
                      <span className="block text-xs text-muted-foreground">{formatCountDate(r.invoice_date)}</span>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    {r.order && r.purchase_order_id ? (
                      <Link
                        href={`/admin/inventory/orders/${r.purchase_order_id}`}
                        className="text-foreground underline-offset-4 hover:underline"
                      >
                        #{r.order.order_number}
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{formatMoney(num(r.total))}</TableCell>
                  <TableCell>
                    <InvoiceStatusBadge status={r.status} />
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
