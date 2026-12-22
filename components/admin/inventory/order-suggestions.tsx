"use client"

import Link from "next/link"
import { useMemo, useState, useTransition } from "react"
import { usePathname, useRouter } from "next/navigation"
import { toast } from "sonner"
import { createOrdersFromSuggestions } from "@/app/admin/inventory/order-actions"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatDateTime, formatMoney, formatNumber } from "@/lib/inventory/format"

export interface SuggestionRow {
  product_id: string
  product_label: string
  base_unit: string
  vendor_id: string | null
  vendor_name: string | null
  vendor_item_code: string | null
  purchase_unit_id: string | null
  purchase_unit_name: string
  pack_factor: number
  min_order_qty: number | null
  lead_time_days: number | null
  unit_cost: number | null
  target_base: number | null
  usable_base: number
  outstanding_base: number
  draft_base: number | null
  draft_po_id: string | null
  need_base: number
  suggested_units: number
  below_minimum: boolean
  last_counted_at: string | null
  is_stale: boolean
  /** Single-container unit (bottle, can, each) used for readable quantities. */
  each_unit_name: string
  each_factor: number
}

const NO_VENDOR = "none"

function inUnits(base: number | null, factor: number) {
  if (base == null) return "—"
  return formatNumber(base / (factor || 1), 1)
}

function pluralize(unit: string, n: number) {
  if (Math.abs(n) === 1 || /^each$/i.test(unit) || /s$/i.test(unit)) return unit
  if (/(x|ch|sh)$/i.test(unit)) return `${unit}es`
  return `${unit}s`
}

function Quantity({ base, row }: { base: number | null; row: SuggestionRow }) {
  if (base == null) return <>—</>
  const eachFactor = row.each_factor || 1
  const eaches = Number((base / eachFactor).toFixed(1))
  const packFactor = row.pack_factor || 1
  const showPack = packFactor !== eachFactor
  return (
    <span className="flex flex-col items-end">
      <span>
        {formatNumber(eaches, 1)} {pluralize(row.each_unit_name, eaches)}
      </span>
      {showPack ? (
        <span className="text-xs text-muted-foreground">
          {inUnits(base, packFactor)} {row.purchase_unit_name}
        </span>
      ) : null}
    </span>
  )
}

export function OrderSuggestions({
  rows,
  locations,
  locationId,
  vendors,
}: {
  rows: SuggestionRow[]
  locations: { id: number; name: string }[]
  locationId: number
  vendors: { id: string; name: string }[]
}) {
  const router = useRouter()
  const pathname = usePathname()
  const [isPending, startTransition] = useTransition()
  const [busyGroup, setBusyGroup] = useState<string | null>(null)
  const [showAll, setShowAll] = useState(false)
  const [created, setCreated] = useState<{ id: string; order_number: number }[]>([])
  const [qty, setQty] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      rows.map((r) => [
        r.product_id,
        String(r.draft_base != null ? Number((r.draft_base / (r.pack_factor || 1)).toFixed(2)) : r.suggested_units),
      ]),
    ),
  )
  const [vendorPick, setVendorPick] = useState<Record<string, string>>({})

  const groups = useMemo(() => {
    const visible = rows.filter((r) => showAll || r.suggested_units > 0 || r.draft_po_id)
    const map = new Map<string, { name: string; rows: SuggestionRow[] }>()
    for (const r of visible) {
      const key = r.vendor_id ?? NO_VENDOR
      if (!map.has(key)) map.set(key, { name: r.vendor_name ?? "No supplier set", rows: [] })
      map.get(key)!.rows.push(r)
    }
    return [...map].sort(([a, ga], [b, gb]) =>
      a === NO_VENDOR ? 1 : b === NO_VENDOR ? -1 : ga.name.localeCompare(gb.name),
    )
  }, [rows, showAll])

  const units = (r: SuggestionRow) => {
    const n = Number(qty[r.product_id])
    return Number.isFinite(n) && n > 0 ? n : 0
  }

  function create(key: string, groupRows: SuggestionRow[]) {
    const lines = groupRows
      .filter((r) => units(r) > 0)
      .map((r) => ({
        productId: r.product_id,
        vendorId: r.vendor_id ?? vendorPick[r.product_id] ?? "",
        units: units(r),
        unitId: r.purchase_unit_id,
      }))
    if (lines.length === 0) return toast.error("Enter a quantity for at least one item.")
    if (lines.some((l) => !l.vendorId)) return toast.error("Choose a supplier for every item you're ordering.")
    setBusyGroup(key)
    startTransition(async () => {
      const result = await createOrdersFromSuggestions({ locationId, lines })
      setBusyGroup(null)
      if (!result.ok) return void toast.error(result.error ?? "Could not create the order.")
      const orders = result.data ?? []
      setCreated(orders)
      toast.success(orders.length === 1 ? `Draft PO #${orders[0].order_number} saved` : `${orders.length} draft POs saved`)
      router.refresh()
    })
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        {locations.length > 1 ? (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="suggestions-location" className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Location
            </Label>
            <Select
              value={String(locationId)}
              onValueChange={(v) => startTransition(() => router.push(`${pathname}?location=${v}`))}
            >
              <SelectTrigger id="suggestions-location" className="w-full sm:w-56">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {locations.map((l) => (
                  <SelectItem key={l.id} value={String(l.id)}>
                    {l.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : (
          <span />
        )}
        <div className="flex items-center gap-2">
          <Switch id="suggestions-show-all" checked={showAll} onCheckedChange={setShowAll} />
          <Label htmlFor="suggestions-show-all">Show items that don&apos;t need ordering</Label>
        </div>
      </div>

      {created.length > 0 ? (
        <div role="status" className="flex flex-wrap items-center gap-2 rounded-md border border-primary/40 bg-primary/10 p-3 text-sm text-foreground">
          <span>Saved to draft:</span>
          {created.map((o) => (
            <Link key={o.id} href={`/admin/inventory/orders/${o.id}`} className="font-medium text-primary underline-offset-4 hover:underline">
              PO #{o.order_number}
            </Link>
          ))}
        </div>
      ) : null}

      {groups.length === 0 ? (
        <p className="rounded-lg border border-border bg-card p-8 text-center text-sm text-muted-foreground">
          Everything is at or above target, counting stock on the way.
        </p>
      ) : (
        groups.map(([key, group]) => {
          const total = group.rows.reduce((sum, r) => sum + (r.unit_cost ?? 0) * units(r), 0)
          const missingCost = group.rows.some((r) => units(r) > 0 && r.unit_cost == null)
          return (
            <section key={key} aria-labelledby={`supplier-${key}`} className="rounded-lg border border-border bg-card">
              <header className="flex flex-col gap-2 border-b border-border p-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 id={`supplier-${key}`} className="font-semibold text-foreground">
                    {group.name}
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    {group.rows.length} {group.rows.length === 1 ? "item" : "items"} · est. {formatMoney(total)}
                    {missingCost ? " (some prices unknown)" : ""}
                  </p>
                </div>
                <Button onClick={() => create(key, group.rows)} disabled={isPending}>
                  {busyGroup === key ? "Saving…" : "Save draft PO"}
                </Button>
              </header>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Item</TableHead>
                      <TableHead className="text-right">On hand</TableHead>
                      <TableHead className="text-right">On the way</TableHead>
                      <TableHead className="text-right">Target</TableHead>
                      <TableHead className="w-44">Order</TableHead>
                      <TableHead className="text-right">Est. cost</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {group.rows.map((r) => {
                      const f = r.pack_factor || 1
                      const inputId = `qty-${r.product_id}`
                      return (
                        <TableRow key={r.product_id}>
                          <TableCell className="min-w-56">
                            <span className="block font-medium text-foreground">{r.product_label}</span>
                            <span className="block text-xs text-muted-foreground">
                              {r.last_counted_at ? `Counted ${formatDateTime(r.last_counted_at)}` : "Never counted"}
                              {r.is_stale ? <span className="ml-1 font-medium text-destructive">· count is stale</span> : null}
                              {r.vendor_item_code ? ` · #${r.vendor_item_code}` : ""}
                            </span>
                            {r.draft_po_id ? (
                              <Link
                                href={`/admin/inventory/orders/${r.draft_po_id}`}
                                className="text-xs text-primary underline-offset-4 hover:underline"
                              >
                                {inUnits(r.draft_base, f)} {r.purchase_unit_name}
                                {r.draft_base != null && (r.each_factor || 1) !== f
                                  ? ` (${formatNumber(r.draft_base / (r.each_factor || 1), 1)} ${pluralize(r.each_unit_name, r.draft_base / (r.each_factor || 1))})`
                                  : ""}{" "}
                                already on a draft
                              </Link>
                            ) : null}
                            {key === NO_VENDOR ? (
                              <Select
                                value={vendorPick[r.product_id] ?? ""}
                                onValueChange={(v) => setVendorPick((p) => ({ ...p, [r.product_id]: v }))}
                              >
                                <SelectTrigger className="mt-2 h-8 w-full sm:w-56" aria-label={`Supplier for ${r.product_label}`}>
                                  <SelectValue placeholder="Choose supplier" />
                                </SelectTrigger>
                                <SelectContent>
                                  {vendors.map((v) => (
                                    <SelectItem key={v.id} value={v.id}>
                                      {v.name}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            ) : null}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            <Quantity base={r.usable_base} row={r} />
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {r.outstanding_base > 0 ? <Quantity base={r.outstanding_base} row={r} /> : "—"}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            <Quantity base={r.target_base} row={r} />
                          </TableCell>
                          <TableCell>
                            <div className="flex items-center gap-2">
                              <label htmlFor={inputId} className="sr-only">
                                Order quantity for {r.product_label}
                              </label>
                              <Input
                                id={inputId}
                                type="number"
                                inputMode="decimal"
                                min={0}
                                step="any"
                                className="h-8 w-20 text-right tabular-nums"
                                value={qty[r.product_id] ?? ""}
                                onChange={(e) => setQty((q) => ({ ...q, [r.product_id]: e.target.value }))}
                              />
                              <span className="text-xs text-muted-foreground">{r.purchase_unit_name}</span>
                            </div>
                            {r.below_minimum ? (
                              <span className="mt-1 block text-xs text-muted-foreground">
                                Raised to supplier minimum of {formatNumber(r.min_order_qty)}
                              </span>
                            ) : r.min_order_qty && units(r) > 0 && units(r) < r.min_order_qty ? (
                              <span className="mt-1 block text-xs text-destructive">
                                Below supplier minimum of {formatNumber(r.min_order_qty)}
                              </span>
                            ) : null}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {r.unit_cost == null ? "—" : formatMoney(r.unit_cost * units(r))}
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </div>
            </section>
          )
        })
      )}
      <p className="text-xs text-muted-foreground">
        On hand, on the way, and target are shown in single bottles or units, with the purchase unit underneath. Order
        quantities are in each supplier&apos;s purchase unit. Saving again updates the existing draft instead of adding to it.
      </p>
    </div>
  )
}
