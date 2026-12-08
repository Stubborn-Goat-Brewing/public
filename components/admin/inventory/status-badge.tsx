import { cn } from "@/lib/utils"
import {
  COUNT_STATUS_LABEL,
  ORDER_STATUS_LABEL,
  type CountStatus,
  type OrderStatus,
} from "@/lib/inventory/format"

const BASE = "inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap"

export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  return (
    <span
      className={cn(
        BASE,
        status === "open" && "border-primary/40 bg-primary/10 text-primary",
        status === "ordered" && "border-accent-foreground/30 bg-accent text-accent-foreground",
        status === "closed" && "border-border bg-muted text-muted-foreground",
      )}
    >
      {ORDER_STATUS_LABEL[status]}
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

export function ProductStatusBadge({ status }: { status: string }) {
  if (status === "carry") {
    return <span className={cn(BASE, "border-border bg-secondary text-secondary-foreground")}>Carry</span>
  }
  return (
    <span className={cn(BASE, "border-destructive/40 bg-destructive/10 text-destructive")}>Discontinue</span>
  )
}
