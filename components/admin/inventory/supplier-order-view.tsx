"use client"

import Link from "next/link"
import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { ArrowLeft } from "lucide-react"
import {
  cancelOrder,
  closeLineShort,
  placeOrder,
  setPoDraftLine,
  type OrderActionResult,
} from "@/app/admin/inventory/order-actions"
import { OrderStatusBadge } from "@/components/admin/inventory/status-badge"
import { ReceiveDialog } from "@/components/admin/inventory/receive-dialog"
import { VendorOrderingDialog, type OrderVendorInfo } from "@/components/admin/inventory/vendor-ordering-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatDateTime, formatMoney, formatNumber, type OrderStatus } from "@/lib/inventory/format"
import { displayUnitOf, formatCount, isBaseUnit } from "@/lib/inventory/units"

export interface PoUnit {
  id: string
  name: string
  factor: number
  is_purchase_unit: boolean
}

export interface PoProduct {
  id: string
  label: string
  base_unit: string
  is_perishable: boolean
  units: PoUnit[]
}

export interface PoLine {
  id: string
  product_id: string
  label: string
  base_unit: string
  is_perishable: boolean
  factor: number
  unit_id: string | null
  unit_name: string
  est_unit_cost: number | null
  ordered_base: number
  received_base: number
  damaged_base: number
  outstanding_base: number
  closed_short_base: number
  closed_short_reason: string | null
}

export interface PoReceipt {
  id: string
  received_at: string
  received_by: string
  notes: string | null
  lines: {
    id: string
    label: string
    base_unit: string
    units: PoUnit[]
    qty_base: number
    condition: string
    unit_cost: number | null
    is_substitute: boolean
    area_name: string | null
    notes: string | null
  }[]
}

export interface PoOrder {
  id: string
  order_number: number
  status: OrderStatus
  vendor_name: string
  location_name: string
  created_at: string
  created_by: string
  placed_at: string | null
  placed_by: string
  closed_at: string | null
  closed_by: string
  canceled_at: string | null
  canceled_by: string
  cancel_reason: string | null
}

const BASE_UNIT = "base"

function inUnits(base: number, factor: number) {
  return formatNumber(base / (factor || 1), 2)
}

export function SupplierOrderView({
  order,
  lines,
  products,
  areas,
  receipts,
  vendorInfo,
}: {
  order: PoOrder
  lines: PoLine[]
  products: PoProduct[]
  areas: { id: string; name: string }[]
  receipts: PoReceipt[]
  vendorInfo: OrderVendorInfo | null
}) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [cancelOpen, setCancelOpen] = useState(false)
  const [cancelReason, setCancelReason] = useState("")
  const [shortLine, setShortLine] = useState<PoLine | null>(null)
  const [shortReason, setShortReason] = useState("")

  const isDraft = order.status === "open"
  const isPlaced = order.status === "ordered"
  const partial = isPlaced && receipts.length > 0
  const estTotal = lines.reduce((sum, l) => sum + (l.est_unit_cost ?? 0) * (l.ordered_base / l.factor), 0)

  function run(action: () => Promise<OrderActionResult<unknown>>, success: string, after?: () => void) {
    startTransition(async () => {
      const result = await action()
      if (!result.ok) return void toast.error(result.error ?? "Something went wrong.")
      toast.success(success)
      after?.()
      router.refresh()
    })
  }

  return (
    <div className="flex flex-col gap-6">
      <Link
        href="/admin/inventory/orders"
        className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        Orders
      </Link>

      <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-balance text-2xl font-semibold text-foreground">
              PO #{order.order_number} · {order.vendor_name}
            </h1>
            <OrderStatusBadge status={order.status} version={2} partial={partial} />
          </div>
          <p className="text-sm leading-relaxed text-muted-foreground">
            {order.location_name} · created {formatDateTime(order.created_at)} by {order.created_by}
            {order.placed_at ? ` · placed ${formatDateTime(order.placed_at)} by ${order.placed_by}` : ""}
            {order.closed_at ? ` · received ${formatDateTime(order.closed_at)}` : ""}
          </p>
          <p className="text-sm text-muted-foreground">Estimated total {formatMoney(estTotal)}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {vendorInfo ? <VendorOrderingDialog vendor={vendorInfo} /> : null}
          {isDraft ? (
            <Button onClick={() => run(() => placeOrder({ poId: order.id }), "Order placed")} disabled={isPending || lines.length === 0}>
              Mark as placed
            </Button>
          ) : null}
          {isPlaced ? <ReceiveDialog poId={order.id} lines={lines} products={products} areas={areas} /> : null}
          {(isDraft || isPlaced) && receipts.length === 0 ? (
            <Button variant="outline" onClick={() => setCancelOpen(true)} disabled={isPending}>
              {isDraft ? "Discard draft" : "Cancel order"}
            </Button>
          ) : null}
        </div>
      </header>

      {order.status === "canceled" ? (
        <p role="status" className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          Canceled {formatDateTime(order.canceled_at)} by {order.canceled_by}
          {order.cancel_reason ? `: ${order.cancel_reason}` : "."}
        </p>
      ) : null}

      <section aria-labelledby="po-lines" className="rounded-lg border border-border bg-card">
        <h2 id="po-lines" className="border-b border-border p-4 font-semibold text-foreground">
          Items
        </h2>
        <div className="overflow-x-auto">
          {isDraft ? (
            <DraftLines poId={order.id} lines={lines} disabled={isPending} run={run} />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Item</TableHead>
                  <TableHead className="text-right">Ordered</TableHead>
                  <TableHead className="text-right">Received</TableHead>
                  <TableHead className="text-right">Damaged</TableHead>
                  <TableHead className="text-right">Outstanding</TableHead>
                  <TableHead className="text-right">Est. cost</TableHead>
                  {isPlaced ? <TableHead className="sr-only">Actions</TableHead> : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {lines.map((l) => (
                  <TableRow key={l.id}>
                    <TableCell className="min-w-56">
                      <span className="block font-medium text-foreground">{l.label}</span>
                      {l.closed_short_base > 0 ? (
                        <span className="block text-xs text-muted-foreground">
                          Closed short {inUnits(l.closed_short_base, l.factor)} {l.unit_name}
                          {l.closed_short_reason ? `: ${l.closed_short_reason}` : ""}
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">
                      {inUnits(l.ordered_base, l.factor)} {l.unit_name}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{inUnits(l.received_base, l.factor)}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {l.damaged_base > 0 ? inUnits(l.damaged_base, l.factor) : "—"}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {l.outstanding_base > 0 ? (
                        <span className="font-medium text-foreground">{inUnits(l.outstanding_base, l.factor)}</span>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {l.est_unit_cost == null ? "—" : formatMoney(l.est_unit_cost * (l.ordered_base / l.factor))}
                    </TableCell>
                    {isPlaced ? (
                      <TableCell className="text-right">
                        {l.outstanding_base > 0 ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setShortReason("")
                              setShortLine(l)
                            }}
                          >
                            Close short
                          </Button>
                        ) : null}
                      </TableCell>
                    ) : null}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>
        {isDraft ? <AddDraftLine poId={order.id} products={products} lines={lines} disabled={isPending} run={run} /> : null}
      </section>

      {receipts.length > 0 ? (
        <section aria-labelledby="po-receipts" className="flex flex-col gap-3">
          <h2 id="po-receipts" className="font-semibold text-foreground">
            Receipts
          </h2>
          {receipts.map((r) => (
            <article key={r.id} className="rounded-lg border border-border bg-card p-4">
              <p className="text-sm font-medium text-foreground">
                {formatDateTime(r.received_at)} · {r.received_by}
              </p>
              {r.notes ? <p className="mt-1 text-sm text-muted-foreground">{r.notes}</p> : null}
              <ul className="mt-2 flex flex-col gap-1 text-sm">
                {r.lines.map((l) => {
                  const ctx = { baseUnit: isBaseUnit(l.base_unit) ? l.base_unit : "each", units: l.units } as const
                  const display = displayUnitOf(ctx)
                  return (
                  <li key={l.id} className="flex flex-wrap gap-x-2 text-foreground">
                    <span>
                      {formatCount(l.qty_base, ctx)} · {l.label}
                    </span>
                    <span className="text-muted-foreground">
                      {[
                        l.condition !== "usable" ? l.condition : null,
                        l.is_substitute ? "substitute" : null,
                        l.unit_cost != null
                          ? display
                            ? `${formatMoney(l.unit_cost * display.factor)}/${display.name}`
                            : `${formatMoney(l.unit_cost)}/${l.base_unit}`
                          : null,
                        l.area_name,
                        l.notes,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </li>
                  )
                })}
              </ul>
            </article>
          ))}
        </section>
      ) : null}

      <Dialog open={cancelOpen} onOpenChange={setCancelOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{isDraft ? "Discard this draft?" : "Cancel this order?"}</DialogTitle>
            <DialogDescription>
              {isDraft
                ? "The draft is kept as canceled for the record. Items go back into suggestions."
                : "Let the supplier know separately. Items go back into suggestions."}
            </DialogDescription>
          </DialogHeader>
          {isPlaced ? (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="cancel-reason">Reason</Label>
              <Textarea
                id="cancel-reason"
                maxLength={300}
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
              />
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setCancelOpen(false)}>
              Keep it
            </Button>
            <Button
              variant="destructive"
              disabled={isPending || (isPlaced && !cancelReason.trim())}
              onClick={() =>
                run(() => cancelOrder({ poId: order.id, reason: cancelReason }), isDraft ? "Draft discarded" : "Order canceled", () =>
                  setCancelOpen(false),
                )
              }
            >
              {isDraft ? "Discard draft" : "Cancel order"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={shortLine != null} onOpenChange={(open) => !open && setShortLine(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Close {shortLine?.label} short?</DialogTitle>
            <DialogDescription>
              The remaining {shortLine ? inUnits(shortLine.outstanding_base, shortLine.factor) : ""} {shortLine?.unit_name} stop
              counting as on the way.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="short-reason">Reason</Label>
            <Textarea
              id="short-reason"
              maxLength={300}
              placeholder="Out of stock at supplier"
              value={shortReason}
              onChange={(e) => setShortReason(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShortLine(null)}>
              Back
            </Button>
            <Button
              disabled={isPending || !shortReason.trim()}
              onClick={() =>
                shortLine &&
                run(() => closeLineShort({ lineId: shortLine.id, reason: shortReason }), "Line closed short", () => setShortLine(null))
              }
            >
              Close short
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

type Run = (action: () => Promise<OrderActionResult<unknown>>, success: string, after?: () => void) => void

function DraftLines({ poId, lines, disabled, run }: { poId: string; lines: PoLine[]; disabled: boolean; run: Run }) {
  const [qty, setQty] = useState<Record<string, string>>(() =>
    Object.fromEntries(lines.map((l) => [l.id, String(Number((l.ordered_base / l.factor).toFixed(2)))])),
  )

  function save(l: PoLine) {
    const units = Number(qty[l.id])
    if (!Number.isFinite(units) || units < 0) return toast.error("Enter a quantity of zero or more.")
    if (Math.abs(units - l.ordered_base / l.factor) < 1e-9) return
    run(
      () => setPoDraftLine({ poId, productId: l.product_id, units, unitId: l.unit_id }),
      units === 0 ? "Item removed" : "Quantity saved",
    )
  }

  if (lines.length === 0) {
    return <p className="p-6 text-center text-sm text-muted-foreground">No items yet. Add one below.</p>
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Item</TableHead>
          <TableHead className="w-48">Quantity</TableHead>
          <TableHead className="text-right">Est. cost</TableHead>
          <TableHead className="sr-only">Actions</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {lines.map((l) => {
          const units = Number(qty[l.id]) || 0
          return (
            <TableRow key={l.id}>
              <TableCell className="min-w-56 font-medium text-foreground">{l.label}</TableCell>
              <TableCell>
                <div className="flex items-center gap-2">
                  <label htmlFor={`draft-${l.id}`} className="sr-only">
                    Quantity of {l.label}
                  </label>
                  <Input
                    id={`draft-${l.id}`}
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step="any"
                    className="h-8 w-20 text-right tabular-nums"
                    value={qty[l.id] ?? ""}
                    disabled={disabled}
                    onChange={(e) => setQty((q) => ({ ...q, [l.id]: e.target.value }))}
                    onBlur={() => save(l)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229) save(l)
                    }}
                  />
                  <span className="text-xs text-muted-foreground">{l.unit_name}</span>
                </div>
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {l.est_unit_cost == null ? "—" : formatMoney(l.est_unit_cost * units)}
              </TableCell>
              <TableCell className="text-right">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={disabled}
                  onClick={() => run(() => setPoDraftLine({ poId, productId: l.product_id, units: 0, unitId: l.unit_id }), "Item removed")}
                >
                  Remove
                </Button>
              </TableCell>
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
  )
}

function AddDraftLine({
  poId,
  products,
  lines,
  disabled,
  run,
}: {
  poId: string
  products: PoProduct[]
  lines: PoLine[]
  disabled: boolean
  run: Run
}) {
  const onOrder = new Set(lines.map((l) => l.product_id))
  const options = products.filter((p) => !onOrder.has(p.id))
  const [productId, setProductId] = useState("")
  const [unitId, setUnitId] = useState(BASE_UNIT)
  const [units, setUnits] = useState("1")
  const product = options.find((p) => p.id === productId)

  if (options.length === 0) return null

  return (
    <div className="flex flex-col gap-3 border-t border-border p-4 sm:flex-row sm:items-end">
      <div className="flex flex-1 flex-col gap-1.5">
        <Label htmlFor="add-item">Add item</Label>
        <Select
          value={productId}
          onValueChange={(v) => {
            setProductId(v)
            const p = options.find((o) => o.id === v)
            setUnitId(p?.units.find((u) => u.is_purchase_unit)?.id ?? p?.units[0]?.id ?? BASE_UNIT)
          }}
        >
          <SelectTrigger id="add-item">
            <SelectValue placeholder="Choose an item" />
          </SelectTrigger>
          <SelectContent>
            {options.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="add-qty">Quantity</Label>
        <Input
          id="add-qty"
          type="number"
          inputMode="decimal"
          min={0}
          step="any"
          className="w-24"
          value={units}
          onChange={(e) => setUnits(e.target.value)}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="add-unit">Unit</Label>
        <Select value={unitId} onValueChange={setUnitId} disabled={!product}>
          <SelectTrigger id="add-unit" className="w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {product?.units.map((u) => (
              <SelectItem key={u.id} value={u.id}>
                {u.name}
              </SelectItem>
            ))}
            <SelectItem value={BASE_UNIT}>{product?.base_unit ?? "each"}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <Button
        disabled={disabled || !product || !(Number(units) > 0)}
        onClick={() =>
          run(
            () => setPoDraftLine({ poId, productId, units: Number(units), unitId: unitId === BASE_UNIT ? null : unitId }),
            "Item added",
            () => {
              setProductId("")
              setUnits("1")
            },
          )
        }
      >
        Add
      </Button>
    </div>
  )
}
