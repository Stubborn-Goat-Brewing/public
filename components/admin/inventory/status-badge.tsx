import { cn } from "@/lib/utils"
import {
  COUNT_STATUS_LABEL,
  ORDER_STATUS_LABEL,
  PO_STATUS_LABEL,
  type CountStatus,
  type OrderStatus,
} from "@/lib/inventory/format"
import { INVOICE_STATUS_LABEL, type InvoiceStatus } from "@/lib/inventory/invoices"

const BASE = "inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap"

export function OrderStatusBadge({
  status,
  version = 1,
  partial = false,
}: {
  status: OrderStatus
  version?: number
  partial?: boolean
}) {
  const label = partial ? "Partially received" : (version === 2 ? PO_STATUS_LABEL : ORDER_STATUS_LABEL)[status]
  return (
    <span
      className={cn(
        BASE,
        status === "open" && "border-primary/40 bg-primary/10 text-primary",
        status === "ordered" && "border-accent-foreground/30 bg-accent text-accent-foreground",
        status === "closed" && "border-border bg-muted text-muted-foreground",
        status === "canceled" && "border-destructive/40 bg-destructive/10 text-destructive",
      )}
    >
      {label}
    </span>
  )
}

export function CountStatusBadge({ status }: { status: CountStatus }) {
  return (
    <span
      className={cn(
        BASE,
        status === "draft"
          ? "border-primary/40 bg-primary/10 text-primary"
          : "border-border bg-muted text-muted-foreground",
      )}
    >
      {COUNT_STATUS_LABEL[status]}
    </span>
  )
}

export function InvoiceStatusBadge({ status }: { status: InvoiceStatus }) {
  return (
    <span
      className={cn(
        BASE,
        (status === "uploading" || status === "extracting") && "border-border bg-muted text-muted-foreground",
        status === "needs_review" && "border-primary/40 bg-primary/10 text-primary",
        status === "approved" && "border-accent-foreground/30 bg-accent text-accent-foreground",
        (status === "failed" || status === "disputed") && "border-destructive/40 bg-destructive/10 text-destructive",
      )}
    >
      {INVOICE_STATUS_LABEL[status]}
    </span>
  )
}

export function ProductStatusBadge({ status }: { status: string }) {
  if (status === "carry") {
    return <span className={cn(BASE, "border-border bg-secondary text-secondary-foreground")}>Carry</span>
  }
  return (
    <span className={cn(BASE, "border-destructive/40 bg-destructive/10 text-destructive")}>Discontinue</span>
  )
}
