import Link from "next/link"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatCountDate } from "@/lib/inventory/format"
import { formatMoney, pctChange } from "@/lib/inventory/invoices"
import { cn } from "@/lib/utils"

export interface PriceHistoryRow {
  id: string
  vendor_id: string
  vendor_name: string
  invoice_id: string
  invoice_number: string | null
  invoice_date: string
  vendor_item_code: string | null
  unit: "case" | "each"
  quantity: number | null
  unit_price: number
  units_per_case: number
  cost_per_each: number
  cost_per_base: number
}

function Change({ value }: { value: number | null }) {
  if (value === null || Math.abs(value) < 0.05) return <span className="text-muted-foreground">—</span>
  return (
    <span className={cn("tabular-nums", value > 0 ? "text-destructive" : "text-primary")}>
      {`${value > 0 ? "+" : ""}${value.toFixed(1)}%`}
    </span>
  )
}

/** Rows must be sorted newest first. */
export function ProductPriceHistory({
  rows,
  baseLabel = null,
  hasBuyPack = true,
}: {
  rows: PriceHistoryRow[]
  /** Base unit label (e.g. "oz") for weight/volume items; null for items counted as each. */
  baseLabel?: string | null
  hasBuyPack?: boolean
}) {
  const showBase = Boolean(baseLabel) && hasBuyPack
  const byVendor = new Map<string, PriceHistoryRow[]>()
  for (const r of rows) byVendor.set(r.vendor_id, [...(byVendor.get(r.vendor_id) ?? []), r])
  const summaries = [...byVendor.values()].map((list) => {
    const costs = list.map((r) => r.cost_per_each)
    return {
      latest: list[0],
      previous: list[1],
      low: Math.min(...costs),
      high: Math.max(...costs),
      count: new Set(list.map((r) => r.invoice_id)).size,
    }
  })
  const cheapest = summaries.length > 1 ? Math.min(...summaries.map((s) => s.latest.cost_per_each)) : null

  if (rows.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-border bg-card px-4 py-6 text-center text-sm text-muted-foreground">
        No prices yet. Prices are recorded when an invoice with this product is approved.
      </p>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {summaries.map(({ latest, previous, low, high, count }) => (
          <li key={latest.vendor_id} className="flex flex-col gap-2 rounded-lg border border-border bg-card p-4">
            <div className="flex items-start justify-between gap-2">
              <p className="font-medium text-foreground">{latest.vendor_name}</p>
              {cheapest !== null && latest.cost_per_each === cheapest ? (
                <span className="rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
                  Lowest now
                </span>
              ) : null}
            </div>
            <p className="text-2xl font-semibold tabular-nums text-foreground">
              {formatMoney(latest.cost_per_each, 4)}
              <span className="ml-1 text-sm font-normal text-muted-foreground">per unit</span>
            </p>
            {showBase ? (
              <p className="-mt-1 text-sm tabular-nums text-foreground">
                {formatMoney(latest.cost_per_base, 4)}
                <span className="ml-1 text-muted-foreground">{`per ${baseLabel} · used for recipe costing`}</span>
              </p>
            ) : null}
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs leading-relaxed">
              <dt className="text-muted-foreground">Last paid</dt>
              <dd className="text-right tabular-nums text-foreground">
                {`${formatMoney(latest.unit_price)}/${latest.unit}`}
              </dd>
              <dt className="text-muted-foreground">Since previous</dt>
              <dd className="text-right">
                <Change value={previous ? pctChange(previous.cost_per_each, latest.cost_per_each) : null} />
              </dd>
              <dt className="text-muted-foreground">Range</dt>
              <dd className="text-right tabular-nums text-foreground">
                {low === high ? formatMoney(low, 4) : `${formatMoney(low, 4)} – ${formatMoney(high, 4)}`}
              </dd>
              <dt className="text-muted-foreground">Invoices</dt>
              <dd className="text-right tabular-nums text-foreground">
                {count} · last {formatCountDate(latest.invoice_date)}
              </dd>
            </dl>
          </li>
        ))}
      </ul>

      <div className="overflow-x-auto rounded-lg border border-border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Date</TableHead>
              <TableHead>Vendor</TableHead>
              <TableHead>Item #</TableHead>
              <TableHead className="text-right">Qty</TableHead>
              <TableHead className="text-right">Price</TableHead>
              <TableHead className="text-right">Per unit</TableHead>
              {showBase ? <TableHead className="text-right">{`Per ${baseLabel}`}</TableHead> : null}
              <TableHead className="text-right">Change</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => {
              const list = byVendor.get(r.vendor_id) ?? []
              const prev = list[list.indexOf(r) + 1]
              return (
                <TableRow key={r.id}>
                  <TableCell className="whitespace-nowrap">
                    <Link
                      href={`/admin/inventory/invoices/${r.invoice_id}`}
                      className="text-foreground underline-offset-4 hover:underline"
                    >
                      {formatCountDate(r.invoice_date)}
                    </Link>
                    {r.invoice_number ? (
                      <span className="block text-xs text-muted-foreground">#{r.invoice_number}</span>
                    ) : null}
                  </TableCell>
                  <TableCell>{r.vendor_name}</TableCell>
                  <TableCell className="font-mono text-xs">{r.vendor_item_code ?? "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {r.quantity ?? "—"} <span className="text-xs text-muted-foreground">{r.unit}</span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{formatMoney(r.unit_price)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatMoney(r.cost_per_each, 4)}</TableCell>
                  {showBase ? (
                    <TableCell className="text-right tabular-nums">{formatMoney(r.cost_per_base, 4)}</TableCell>
                  ) : null}
                  <TableCell className="text-right">
                    <Change value={prev ? pctChange(prev.cost_per_each, r.cost_per_each) : null} />
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        Per unit = case price ÷ units per case at the time of the invoice.
        {showBase ? ` Per ${baseLabel} uses the size of the pack marked "Buy in".` : ""}
        {baseLabel && !hasBuyPack ? ` Mark a "Buy in" pack to see cost per ${baseLabel}.` : ""} Change compares with the
        previous invoice from the same vendor.
      </p>
    </div>
  )
}
