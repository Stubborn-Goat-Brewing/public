import { AlertTriangle } from "lucide-react"
import type { EntryItem } from "./count-entry"
import { formatDate } from "@/lib/inventory/format"
import { formatCount } from "@/lib/inventory/units"
import { cn } from "@/lib/utils"

export interface VarianceRow {
  product_id: string
  product_label: string
  base_unit: string
  counted: number
  expected: number
  variance: number
  absorbed: number
  flagged: boolean
  period_start: string | null
  received: number
  losses: number
  transfers: number
  pending: number
}

type Format = (qty: number) => string

function signed(qty: number, fmt: Format) {
  return `${qty > 0 ? "+" : qty < 0 ? "−" : ""}${fmt(Math.abs(qty))}`
}

function ContextLine({ row, fmt }: { row: VarianceRow; fmt: Format }) {
  const since = row.period_start ? `since ${formatDate(row.period_start)}` : "before this count"
  const parts = [
    `Received ${fmt(row.received)}`,
    `Waste and use ${fmt(Math.abs(row.losses))}`,
    row.transfers !== 0 ? `Transfers ${signed(row.transfers, fmt)}` : null,
  ].filter(Boolean)
  return (
    <div className="flex flex-col gap-0.5 text-xs leading-relaxed text-muted-foreground">
      <span>
        {parts.join(" · ")} {since}
      </span>
      {row.absorbed !== 0 ? <span>Logged after the count but already on the shelf: {fmt(row.absorbed)}</span> : null}
      {row.pending > 0 ? <span>On order, not yet received: {fmt(row.pending)}</span> : null}
    </div>
  )
}

function ReportRow({ row, fmt }: { row: VarianceRow; fmt: Format }) {
  return (
    <li className="flex flex-col gap-1.5 p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span className="font-medium text-card-foreground">{row.product_label}</span>
        <span className="text-sm tabular-nums text-muted-foreground">
          Counted {fmt(row.counted)} · expected {fmt(row.expected)} ·{" "}
          <span className={cn("font-medium", row.variance < 0 ? "text-destructive" : "text-foreground")}>
            {signed(row.variance, fmt)}
          </span>
        </span>
      </div>
      <ContextLine row={row} fmt={fmt} />
    </li>
  )
}

export function VarianceReport({ rows, items }: { rows: VarianceRow[]; items: Map<string, EntryItem> }) {
  const formatterFor =
    (row: VarianceRow): Format =>
    (qty) => {
      const item = items.get(row.product_id)
      return item ? formatCount(qty, item) : `${Number(qty.toFixed(2))} ${row.base_unit}`
    }
  const byDifference = (a: VarianceRow, b: VarianceRow) => Math.abs(b.variance) - Math.abs(a.variance)
  const flagged = rows.filter((r) => r.flagged).sort(byDifference)
  const others = rows.filter((r) => !r.flagged).sort(byDifference)

  return (
    <section aria-labelledby="variance-heading" className="flex flex-col gap-3">
      <div>
        <h2 id="variance-heading" className="text-lg font-semibold text-foreground">
          Differences to review
        </h2>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Stock was set to what was counted. Each line shows what was logged since the last count, to help explain the
          difference.
        </p>
      </div>

      {flagged.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">
          No large differences from expected stock.
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          <p className="flex items-center gap-2 text-sm font-medium text-foreground">
            <AlertTriangle className="h-4 w-4 text-destructive" aria-hidden="true" />
            {flagged.length} large difference{flagged.length === 1 ? "" : "s"}
          </p>
          <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
            {flagged.map((r) => (
              <ReportRow key={r.product_id} row={r} fmt={formatterFor(r)} />
            ))}
          </ul>
        </div>
      )}

      {others.length > 0 ? (
        <details className="group rounded-lg border border-border bg-card">
          <summary className="cursor-pointer px-3 py-2.5 text-sm font-medium text-foreground">
            Other counted items ({others.length})
          </summary>
          <ul className="divide-y divide-border border-t border-border">
            {others.map((r) => (
              <ReportRow key={r.product_id} row={r} fmt={formatterFor(r)} />
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  )
}
