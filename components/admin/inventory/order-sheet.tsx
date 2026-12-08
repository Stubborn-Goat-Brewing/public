"use client"

import { useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { AlertCircle, Check, Loader2, Plus, Trash2 } from "lucide-react"
import { toast } from "sonner"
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
import { OrderStatusBadge } from "./status-badge"
import {
  addOrderLine,
  closeOrder,
  completeOrdering,
  recordOrderLine,
  recordReceiptLine,
  removeOrderLine,
  reopenOrdering,
  updateOrderNotes,
} from "@/app/admin/inventory/actions"
import {
  formatCases,
  formatCountDate,
  formatDateTime,
  groupBy,
  localInputToIso,
  type OrderStatus,
} from "@/lib/inventory/format"
import { cn } from "@/lib/utils"

export interface OrderSheetOrder {
  id: string
  order_number: number
  status: OrderStatus
  notes: string | null
  location_name: string
  inventory_count_id: string | null
  count_date: string | null
  created_at: string
  created_by_email: string | null
  ordering_completed_at: string | null
  ordering_completed_by_email: string | null
  closed_at: string | null
  closed_by_email: string | null
}

export interface OrderLine {
  id: string
  product_id: string
  sku: string
  brand: string
  product_name: string
  container_size: string
  units_per_case: number
  vendor: string
  category: string
  par_level: number
  on_hand: number
  on_order: number
  suggested_qty: number
  suggested_cases: number
  ordered_qty: number | null
  ordered_at: string | null
  ordered_by_email: string | null
  received_qty: number | null
  received_at: string | null
  received_by_email: string | null
  notes: string | null
  is_added_manually: boolean
}

type SaveState = "saving" | "saved" | "error"

function parseQty(raw: string): number | null | "invalid" {
  const trimmed = raw.trim()
  if (trimmed === "") return null
  const n = Number(trimmed)
  return Number.isInteger(n) && n >= 0 && n <= 100000 ? n : "invalid"
}

export function OrderSheet({
  order,
  lines: initialLines,
  addableProducts,
}: {
  order: OrderSheetOrder
  lines: OrderLine[]
  addableProducts: { id: string; label: string; vendor: string }[]
}) {
  const router = useRouter()
  const [lines, setLines] = useState(initialLines)
  const [inputs, setInputs] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      initialLines.map((l) => [
        l.id,
        order.status === "open"
          ? l.ordered_qty === null
            ? ""
            : String(l.ordered_qty)
          : l.received_qty === null
            ? ""
            : String(l.received_qty),
      ]),
    ),
  )
  const [groupTimes, setGroupTimes] = useState<Record<string, string>>({})
  const [saveState, setSaveState] = useState<Record<string, SaveState>>({})
  const [notes, setNotes] = useState(order.notes ?? "")
  const [addProductId, setAddProductId] = useState("")
  const [closeOpen, setCloseOpen] = useState(false)
  const [pending, startTransition] = useTransition()

  const mode = order.status
  const groups = groupBy(lines, (l) => l.vendor)
  const unrecorded = lines.filter((l) => l.ordered_qty === null).length
  const toReceive = lines.filter((l) => (l.ordered_qty ?? 0) > 0)
  const unreceived = toReceive.filter((l) => !l.received_at).length
  const anyReceived = lines.some((l) => l.received_at)
  const anySaving = Object.values(saveState).includes("saving")

  function patchLine(id: string, patch: Partial<OrderLine>) {
    setLines((ls) => ls.map((l) => (l.id === id ? { ...l, ...patch } : l)))
  }

  async function commitOrdered(line: OrderLine, raw: string) {
    const qty = parseQty(raw)
    if (qty === "invalid") {
      setSaveState((s) => ({ ...s, [line.id]: "error" }))
      toast.error("Quantities must be whole numbers of 0 or more.")
      return
    }
    if (qty === line.ordered_qty) return
    const at = localInputToIso(groupTimes[line.vendor] ?? "")
    setSaveState((s) => ({ ...s, [line.id]: "saving" }))
    const result = await recordOrderLine({ lineId: line.id, qty, at, notes: line.notes })
    if (!result?.ok) {
      setSaveState((s) => ({ ...s, [line.id]: "error" }))
      toast.error(result?.error ?? "Could not save.")
      return
    }
    patchLine(line.id, {
      ordered_qty: qty,
      ordered_at: qty ? (at ?? new Date().toISOString()) : null,
    })
    setSaveState((s) => ({ ...s, [line.id]: "saved" }))
  }

  async function commitReceived(line: OrderLine, raw: string) {
    const qty = parseQty(raw)
    if (qty === "invalid") {
      setSaveState((s) => ({ ...s, [line.id]: "error" }))
      toast.error("Quantities must be whole numbers of 0 or more.")
      return
    }
    if (qty === line.received_qty) return
    const at = localInputToIso(groupTimes[line.vendor] ?? "")
    setSaveState((s) => ({ ...s, [line.id]: "saving" }))
    const result = await recordReceiptLine({ lineId: line.id, qty, at })
    if (!result?.ok) {
      setSaveState((s) => ({ ...s, [line.id]: "error" }))
      toast.error(result?.error ?? "Could not save.")
      return
    }
    patchLine(line.id, {
      received_qty: qty,
      received_at: qty === null ? null : (at ?? new Date().toISOString()),
    })
    setSaveState((s) => ({ ...s, [line.id]: "saved" }))
  }

  async function fillGroup(vendorLines: OrderLine[], value: (l: OrderLine) => number) {
    for (const line of vendorLines) {
      const v = String(value(line))
      setInputs((i) => ({ ...i, [line.id]: v }))
      if (mode === "open") await commitOrdered(line, v)
      else await commitReceived(line, v)
    }
  }

  function runTransition(fn: () => Promise<{ ok: boolean; error?: string } | undefined>, success: string) {
    startTransition(async () => {
      const result = await fn()
      if (!result?.ok) {
        toast.error(result?.error ?? "Something went wrong.")
        return
      }
      toast.success(success)
      router.refresh()
    })
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-balance text-2xl font-semibold text-foreground">
              Order #{order.order_number} · {order.location_name}
            </h1>
            <OrderStatusBadge status={order.status} />
          </div>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            Created {formatDateTime(order.created_at)}
            {order.created_by_email ? ` by ${order.created_by_email}` : null}
            {order.inventory_count_id ? (
              <>
                {" · from the "}
                <Link
                  href={`/admin/inventory/counts/${order.inventory_count_id}`}
                  className="text-foreground underline-offset-4 hover:underline"
                >
                  {formatCountDate(order.count_date)} count
                </Link>
              </>
            ) : null}
          </p>
          <OrderTimeline order={order} />
        </div>
      </div>

      <WorkflowSteps status={order.status} />

      {lines.length === 0 && mode === "open" ? (
        <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          Everything was at or above par for this count. Add items below if you still need to order, or mark
          ordering complete.
        </p>
      ) : null}

      {groups.map(([vendor, vendorLines]) => {
        const timeId = `time-${vendor.replace(/\W+/g, "-")}`
        const receivable = vendorLines.filter((l) => (l.ordered_qty ?? 0) > 0)
        return (
          <section
            key={vendor}
            aria-labelledby={`${timeId}-heading`}
            className="overflow-hidden rounded-lg border border-border bg-card"
          >
            <div className="flex flex-col gap-3 border-b border-border bg-muted/40 p-3 md:flex-row md:items-end md:justify-between">
              <div>
                <h2 id={`${timeId}-heading`} className="font-semibold text-card-foreground">
                  {vendor}
                </h2>
                <p className="text-xs text-muted-foreground">
                  {vendorLines.length} item{vendorLines.length === 1 ? "" : "s"}
                </p>
              </div>
              {mode !== "closed" ? (
                <div className="flex flex-wrap items-end gap-2">
                  <div className="flex flex-col gap-1">
                    <Label htmlFor={timeId} className="text-xs text-muted-foreground">
                      {mode === "open" ? "Ordered at" : "Received at"} (blank = now)
                    </Label>
                    <Input
                      id={timeId}
                      type="datetime-local"
                      className="h-9 w-auto"
                      value={groupTimes[vendor] ?? ""}
                      onChange={(e) => setGroupTimes((g) => ({ ...g, [vendor]: e.target.value }))}
                    />
                  </div>
                  {mode === "open" ? (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={anySaving}
                        onClick={() =>
                          fillGroup(
                            vendorLines.filter((l) => l.ordered_qty === null),
                            (l) => l.suggested_cases * l.units_per_case,
                          )
                        }
                      >
                        Order suggested
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={anySaving}
                        onClick={() => fillGroup(vendorLines.filter((l) => l.ordered_qty === null), () => 0)}
                      >
                        Skip rest
                      </Button>
                    </>
                  ) : receivable.length > 0 ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={anySaving}
                      onClick={() =>
                        fillGroup(
                          receivable.filter((l) => !l.received_at),
                          (l) => l.ordered_qty ?? 0,
                        )
                      }
                    >
                      Received as ordered
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </div>

            <ul className="divide-y divide-border">
              {vendorLines.map((line) => (
                <OrderLineRow
                  key={line.id}
                  line={line}
                  mode={mode}
                  value={inputs[line.id] ?? ""}
                  state={saveState[line.id]}
                  onChange={(v) => setInputs((i) => ({ ...i, [line.id]: v }))}
                  onCommit={(v) => (mode === "open" ? commitOrdered(line, v) : commitReceived(line, v))}
                  onRemove={
                    mode === "open" && line.is_added_manually
                      ? () => runTransition(() => removeOrderLine(line.id), "Item removed.")
                      : undefined
                  }
                />
              ))}
            </ul>
          </section>
        )
      })}

      {mode === "open" && addableProducts.length > 0 ? (
        <form
          className="flex flex-col gap-2 rounded-lg border border-dashed border-border p-3 sm:flex-row sm:items-end"
          onSubmit={(e) => {
            e.preventDefault()
            if (!addProductId) return
            runTransition(() => addOrderLine(order.id, addProductId), "Item added.")
            setAddProductId("")
          }}
        >
          <div className="flex flex-1 flex-col gap-1">
            <Label htmlFor="add-product" className="text-sm">
              Add an item that was not below par
            </Label>
            <select
              id="add-product"
              value={addProductId}
              onChange={(e) => setAddProductId(e.target.value)}
              className="h-10 rounded-md border border-input bg-background px-3 text-sm text-foreground"
            >
              <option value="">Choose a product…</option>
              {groupBy(addableProducts, (p) => p.vendor).map(([vendor, items]) => (
                <optgroup key={vendor} label={vendor}>
                  {items.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
          <Button type="submit" variant="outline" disabled={!addProductId || pending}>
            <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
            Add item
          </Button>
        </form>
      ) : null}

      <div className="flex flex-col gap-2">
        <Label htmlFor="order-notes">Order notes</Label>
        <Textarea
          id="order-notes"
          rows={3}
          maxLength={2000}
          disabled={mode === "closed"}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          onBlur={async () => {
            if ((order.notes ?? "") === notes) return
            const result = await updateOrderNotes(order.id, notes)
            if (!result?.ok) toast.error(result?.error ?? "Could not save notes.")
          }}
          placeholder="Vendor confirmation numbers, backorders, delivery windows…"
        />
      </div>

      {mode !== "closed" ? (
        <div className="sticky bottom-0 -mx-4 flex flex-col gap-3 border-t border-border bg-background/95 px-4 py-3 backdrop-blur sm:mx-0 sm:flex-row sm:items-center sm:justify-between sm:rounded-lg sm:border">
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {mode === "open"
              ? unrecorded === 0
                ? "Every item has an ordered quantity."
                : `${unrecorded} item${unrecorded === 1 ? "" : "s"} still need an ordered quantity (enter 0 to skip).`
              : unreceived === 0
                ? "Everything ordered has been received."
                : `${unreceived} of ${toReceive.length} ordered item${toReceive.length === 1 ? "" : "s"} not yet received.`}
          </p>
          <div className="flex flex-wrap gap-2">
            {mode === "open" ? (
              <Button
                disabled={unrecorded > 0 || anySaving || pending}
                onClick={() => runTransition(() => completeOrdering(order.id), "Ordering marked complete.")}
              >
                Mark ordering complete
              </Button>
            ) : (
              <>
                {!anyReceived ? (
                  <Button
                    variant="outline"
                    disabled={pending}
                    onClick={() => runTransition(() => reopenOrdering(order.id), "Ordering reopened.")}
                  >
                    Reopen ordering
                  </Button>
                ) : null}
                <Button disabled={unreceived > 0 || anySaving || pending} onClick={() => setCloseOpen(true)}>
                  Close order
                </Button>
              </>
            )}
          </div>
        </div>
      ) : null}

      <Dialog open={closeOpen} onOpenChange={setCloseOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Close order #{order.order_number}?</DialogTitle>
            <DialogDescription>
              Closed orders are locked and kept for history. Received quantities stop counting as on-order for
              future inventories.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCloseOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={pending}
              onClick={() => {
                setCloseOpen(false)
                runTransition(() => closeOrder(order.id), "Order closed.")
              }}
            >
              Close order
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function OrderLineRow({
  line,
  mode,
  value,
  state,
  onChange,
  onCommit,
  onRemove,
}: {
  line: OrderLine
  mode: OrderStatus
  value: string
  state: SaveState | undefined
  onChange: (v: string) => void
  onCommit: (v: string) => void
  onRemove?: () => void
}) {
  const inputId = `line-${line.id}`
  const skipped = mode !== "open" && (line.ordered_qty ?? 0) === 0
  const variance =
    line.received_qty !== null && line.ordered_qty !== null ? line.received_qty - line.ordered_qty : null
  const editable = mode === "open" || (mode === "ordered" && !skipped)

  return (
    <li className={cn("flex flex-col gap-3 p-3 lg:flex-row lg:items-center lg:gap-6", skipped && "opacity-60")}>
      <div className="min-w-0 flex-1">
        <label htmlFor={editable ? inputId : undefined} className="block font-medium text-card-foreground">
          {line.product_name}
          {line.is_added_manually ? <span className="ml-2 text-xs font-normal text-muted-foreground">Added</span> : null}
        </label>
        <p className="text-sm text-muted-foreground">
          {line.brand} · {line.container_size}
          {line.units_per_case > 1 ? ` · ${line.units_per_case}/case` : null} ·{" "}
          <span className="font-mono text-xs">{line.sku}</span>
        </p>
      </div>

      <dl className="grid grid-cols-4 gap-3 text-sm lg:w-80">
        <Stat label="Par" value={line.par_level} />
        <Stat label="On hand" value={line.on_hand} />
        <Stat label="On order" value={line.on_order} />
        <Stat
          label="Suggested"
          value={line.suggested_cases > 0 ? `${line.suggested_cases} cs` : "—"}
          hint={line.suggested_qty > 0 ? `need ${line.suggested_qty}` : undefined}
        />
      </dl>

      <div className="flex items-center gap-3 lg:w-72 lg:justify-end">
        {mode !== "open" ? (
          <div className="text-sm">
            <span className="block text-xs text-muted-foreground">Ordered</span>
            <span className="font-medium tabular-nums text-foreground">
              {skipped ? "Skipped" : formatCases(line.ordered_qty ?? 0, line.units_per_case)}
            </span>
            {line.ordered_at ? (
              <span className="block text-xs text-muted-foreground">{formatDateTime(line.ordered_at)}</span>
            ) : null}
          </div>
        ) : null}

        {editable ? (
          <div className="flex flex-col gap-1">
            <Label htmlFor={inputId} className="text-xs text-muted-foreground">
              {mode === "open" ? "Ordered (each)" : "Received (each)"}
            </Label>
            <div className="flex items-center gap-2">
              <Input
                id={inputId}
                type="number"
                inputMode="numeric"
                min={0}
                step={1}
                placeholder="—"
                value={value}
                onChange={(e) => onChange(e.target.value)}
                onFocus={(e) => e.currentTarget.select()}
                onBlur={(e) => onCommit(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                    e.preventDefault()
                    e.currentTarget.blur()
                  }
                }}
                aria-invalid={state === "error" || undefined}
                className={cn("h-10 w-24 text-center tabular-nums", state === "error" && "border-destructive")}
              />
              <span className="flex w-4 justify-center" aria-live="polite">
                {state === "saving" ? (
                  <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Saving" />
                ) : state === "saved" ? (
                  <Check className="h-4 w-4 text-primary" aria-label="Saved" />
                ) : state === "error" ? (
                  <AlertCircle className="h-4 w-4 text-destructive" aria-label="Not saved" />
                ) : null}
              </span>
            </div>
            {mode === "open" && value && line.units_per_case > 1 && parseQty(value) !== "invalid" ? (
              <span className="text-xs text-muted-foreground">
                {formatCases(Number(value), line.units_per_case)}
              </span>
            ) : null}
            {mode === "ordered" && variance !== null && variance !== 0 ? (
              <span className={cn("text-xs", variance < 0 ? "text-destructive" : "text-muted-foreground")}>
                {variance > 0 ? `+${variance}` : variance} vs ordered
              </span>
            ) : null}
          </div>
        ) : mode === "closed" && !skipped ? (
          <div className="text-sm">
            <span className="block text-xs text-muted-foreground">Received</span>
            <span className="font-medium tabular-nums text-foreground">
              {formatCases(line.received_qty ?? 0, line.units_per_case)}
            </span>
            <span className="block text-xs text-muted-foreground">{formatDateTime(line.received_at)}</span>
            {variance ? (
              <span className={cn("block text-xs", variance < 0 ? "text-destructive" : "text-muted-foreground")}>
                {variance > 0 ? `+${variance}` : variance} vs ordered
              </span>
            ) : null}
          </div>
        ) : null}

        {onRemove ? (
          <Button size="icon" variant="ghost" onClick={onRemove} aria-label={`Remove ${line.product_name}`}>
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </Button>
        ) : null}
      </div>
    </li>
  )
}

function Stat({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-medium tabular-nums text-foreground">{value}</dd>
      {hint ? <dd className="text-xs text-muted-foreground">{hint}</dd> : null}
    </div>
  )
}

const STEPS: { status: OrderStatus; label: string; detail: string }[] = [
  { status: "open", label: "Order", detail: "Record quantity and time ordered" },
  { status: "ordered", label: "Receive", detail: "Record quantity and time received" },
  { status: "closed", label: "Closed", detail: "Locked for history" },
]

function WorkflowSteps({ status }: { status: OrderStatus }) {
  const current = STEPS.findIndex((s) => s.status === status)
  return (
    <ol className="grid grid-cols-3 gap-2" aria-label="Order progress">
      {STEPS.map((step, i) => (
        <li
          key={step.status}
          aria-current={i === current ? "step" : undefined}
          className={cn(
            "rounded-md border px-3 py-2",
            i === current
              ? "border-primary bg-primary/10"
              : i < current
                ? "border-border bg-muted/50"
                : "border-dashed border-border",
          )}
        >
          <span className={cn("block text-sm font-medium", i <= current ? "text-foreground" : "text-muted-foreground")}>
            {step.label}
          </span>
          <span className="hidden text-xs text-muted-foreground sm:block">{step.detail}</span>
        </li>
      ))}
    </ol>
  )
}

function OrderTimeline({ order }: { order: OrderSheetOrder }) {
  const parts: string[] = []
  if (order.ordering_completed_at) {
    parts.push(
      `Ordering completed ${formatDateTime(order.ordering_completed_at)}${order.ordering_completed_by_email ? ` by ${order.ordering_completed_by_email}` : ""}`,
    )
  }
  if (order.closed_at) {
    parts.push(`Closed ${formatDateTime(order.closed_at)}${order.closed_by_email ? ` by ${order.closed_by_email}` : ""}`)
  }
  if (!parts.length) return null
  return <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{parts.join(" · ")}</p>
}
