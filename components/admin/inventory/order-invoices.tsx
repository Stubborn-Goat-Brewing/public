import Link from "next/link"
import { FileText } from "lucide-react"
import { InvoiceStatusBadge } from "./status-badge"
import { InvoiceUploadDialog, type VendorOption } from "./invoice-upload-dialog"
import { InvoiceManualDialog } from "./invoice-manual-dialog"
import { InvoiceAttachDialog, type AttachableInvoice } from "./invoice-attach-dialog"
import { formatCountDate } from "@/lib/inventory/format"
import { formatMoney, type InvoiceStatus } from "@/lib/inventory/invoices"

export interface OrderInvoiceRow {
  id: string
  status: InvoiceStatus
  invoice_number: string | null
  invoice_date: string | null
  total: number | null
  file_name: string | null
  vendor_name: string
}

export function OrderInvoices({
  orderId,
  invoices,
  orderVendors,
  vendors,
  attachable = [],
  canReview,
  canOpen,
}: {
  orderId: string
  invoices: OrderInvoiceRow[]
  orderVendors: VendorOption[]
  vendors: VendorOption[]
  attachable?: AttachableInvoice[]
  /** Finance: may link existing invoices to this order. */
  canReview: boolean
  /** Finance: may open an invoice's review page. */
  canOpen: boolean
}) {
  const vendorsWithInvoice = new Set(invoices.map((i) => i.vendor_name))
  const missing = orderVendors.filter((v) => !vendorsWithInvoice.has(v.name))

  return (
    <section aria-labelledby="invoices-heading" className="mt-10 flex flex-col gap-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 id="invoices-heading" className="text-lg font-semibold text-foreground">
            Invoices
          </h2>
          <p className="text-pretty text-sm leading-relaxed text-muted-foreground">
            Upload each vendor&apos;s invoice when it arrives. Finance checks it against this order and approves it for payment.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canReview ? <InvoiceAttachDialog orderId={orderId} invoices={attachable} /> : null}
          <InvoiceManualDialog orderId={orderId} orderVendors={orderVendors} vendors={vendors} />
          <InvoiceUploadDialog orderId={orderId} orderVendors={orderVendors} vendors={vendors} />
        </div>
      </div>

      {invoices.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border bg-card px-4 py-6 text-center text-sm text-muted-foreground">
          No invoices yet.
        </p>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
          {invoices.map((invoice) => {
            const row = (
              <>
                <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium text-foreground">{invoice.vendor_name}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {invoice.invoice_number ? `#${invoice.invoice_number}` : (invoice.file_name ?? "No number")}
                    {invoice.invoice_date ? ` · ${formatCountDate(invoice.invoice_date)}` : ""}
                  </span>
                </span>
                <span className="tabular-nums text-sm text-foreground">{formatMoney(invoice.total)}</span>
                <InvoiceStatusBadge status={invoice.status} />
              </>
            )
            const rowClass = "flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3"
            return (
              <li key={invoice.id}>
                {canOpen ? (
                  <Link
                    href={`/admin/inventory/invoices/${invoice.id}`}
                    className={`${rowClass} hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none`}
                  >
                    {row}
                  </Link>
                ) : (
                  <div className={rowClass}>{row}</div>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {missing.length && invoices.length ? (
        <p className="text-xs leading-relaxed text-muted-foreground">
          Still waiting on: {missing.map((v) => v.name).join(", ")}
        </p>
      ) : null}
    </section>
  )
}
