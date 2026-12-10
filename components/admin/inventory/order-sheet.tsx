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
  recordLineNotReceived,
  recordOrderLine,
  recordReceiptLine,
  removeOrderLine,
  reopenOrdering,
  updateOrderNotes,
} from "@/app/admin/inventory/actions"
import {
  allowedOrderUnits,
  dateInputToIso,
  formatCountDate,
  formatDate,
  formatDateTime,
  formatOrderQty,
  groupBy,
  isoToDateInput,
  NOT_RECEIVED_NOTE_MAX,
  NOT_RECEIVED_REASONS,
  notReceivedLabel,
  todayDateInput,
  toOrderUnit,
  type NotReceivedReason,
  type OrderStatus,
  type OrderUnit,
  type OrderUnitRule,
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

function ProductDetail({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex gap-1.5">
      <dt className="shrink-0">{label}:</dt>
      <dd className="min-w-0 text-card-foreground">{value}</dd>
    </div>
  )
}

export interface OrderLine {
  id: string
  product_id: string
  sku: string
  brand: string
  product_name: string
  container_size: string
  units_per_case: number
  order_unit: OrderUnitRule
  vendor: string
  category: string
  par_level: number
  on_hand: number
  on_order: number
  suggested_qty: number
  suggested_cases: number
  ordered_unit: OrderUnit | null
  ordered_qty: number | null
  ordered_at: string | null
  ordered_by_email: string | null
  not_ordered_reason: string | null
  received_qty: number | null
  received_at: string | null
  received_by_email: string | null
  not_received_reason: NotReceivedReason | null
  not_received_note: string | null
  notes: string | null
  is_added_manually: boolean
}

/** Pre-fills each vendor's date field with the most recent date already saved for that vendor. */
function initialGroupDates(lines: OrderLine[], status: OrderStatus): Record<string, string> {
  const dates: Record<string, string> = {}
  for (const line of lines) {
    const stamp = status === "open" ? ((line.ordered_qty ?? 0) > 0 ? line.ordered_at : null) : line.received_at
    const value = isoToDateInput(stamp)
    if (value && (!dates[line.vendor] || value > dates[line.vendor])) dates[line.vendor] = value
  }
  return dates
}

type SaveState = "saving" | "saved" | "error"

function parseQty(raw: string): number | null | "invalid" {
  const trimmed = raw.trim()
  if (trimmed === "") return null
  const n = Number(trimmed)
  return Number.isInteger(n) && n >= 0 && n <= 100000 ? n : "invalid"
}

/** The unit a line is currently entered in: what it was ordered in, else the product's first allowed unit. */
function initialUnit(line: OrderLine): OrderUnit {
  const allowed = allowedOrderUnits(line.order_unit, line.units_per_case)
  return line.ordered_unit && allowed.includes(line.ordered_unit) ? line.ordered_unit : allowed[0]
}

function toUnits(qty: number, unit: OrderUnit, unitsPerCase: number): number {
  return unit === "case" ? qty * Math.max(unitsPerCase, 1) : qty
}

/** Pre-fills an input in the entry unit; falls back to each when a stored amount isn't whole cases. */
function displayValue(each: number | null, unit: OrderUnit, unitsPerCase: number): string {
  if (each === null) return ""
  const v = toOrderUnit(each, unit, unitsPerCase)
  return Number.isInteger(v) ? String(v) : String(each)
}

function suggestedIn(line: OrderLine, unit: OrderUnit): number {
  return unit === "case" ? line.suggested_cases : line.suggested_qty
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
  const [units, setUnits] = useState<Record<string, OrderUnit>>(() =>
    Object.fromEntries(initialLines.map((l) => [l.id, initialUnit(l)])),
  )
  const [inputs, setInputs] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      initialLines.map((l) => {
        if (order.status === "open") return [l.id, displayValue(l.ordered_qty, initialUnit(l), l.units_per_case)]
        return [l.id, displayValue(l.received_qty, l.ordered_unit ?? "each", l.units_per_case)]
      }),
    ),
  )
  const [reasons, setReasons] = useState<Record<string, string>>(() =>
    Object.fromEntries(initialLines.map((l) => [l.id, l.not_ordered_reason ?? ""])),
  )
  const [notReceived, setNotReceived] = useState<Record<string, string>>(() =>
    Object.fromEntries(initialLines.map((l) => [l.id, l.not_received_reason ?? ""])),
  )
  const [notReceivedNotes, setNotReceivedNotes] = useState<Record<string, string>>(() =>
    Object.fromEntries(initialLines.map((l) => [l.id, l.not_received_note ?? ""])),
  )
  const [groupTimes, setGroupTimes] = useState<Record<string, string>>(() =>
    initialGroupDates(initialLines, order.status),
  )
  const [saveState, setSaveState] = useState<Record<string, SaveState>>({})
  const [notes, setNotes] = useState(order.notes ?? "")
  const [addProductId, setAddProductId] = useState("")
  const [closeOpen, setCloseOpen] = useState(false)
  const [pending, startTransition] = useTransition()

  const mode = order.status
  // Once ordering is complete, items entered as 0 are no longer part of the order.
  const shownLines = mode === "open" ? lines : lines.filter((l) => (l.ordered_qty ?? 0) > 0)
  const groups = groupBy(shownLines, (l) => l.vendor)
  const unrecorded = lines.filter((l) => l.ordered_qty === null).length
  const missingReason = lines.filter((l) => l.ordered_qty === 0 && !l.not_ordered_reason).length
  const toReceive = lines.filter((l) => (l.ordered_qty ?? 0) > 0)
  const unreceived = toReceive.filter((l) => !l.received_at).length
  const anyReceived = lines.some((l) => l.received_at)
  const anySaving = Object.values(saveState).includes("saving")

  function patchLine(id: string, patch: Partial<OrderLine>) {
    setLines((ls) => ls.map((l) => (l.id === id ? { ...l, ...patch } : l)))
  }

  async function commitOrdered(
    line: OrderLine,
    raw: string,
    unit: OrderUnit = units[line.id] ?? initialUnit(line),
    rawReason: string = reasons[line.id] ?? "",
  ) {
    const qty = parseQty(raw)
    if (qty === "invalid") {
      setSaveState((s) => ({ ...s, [line.id]: "error" }))
      toast.error("Quantities must be whole numbers of 0 or more.")
      return
    }
    const reason = qty === 0 ? rawReason.trim() || null : null
    // A zero waits for its reason; the reason field appears under the quantity.
    if (qty === 0 && !reason) {
      setSaveState((s) => {
        const { [line.id]: _, ...rest } = s
        return rest
      })
      return
    }
    const each = qty === null ? null : toUnits(qty, unit, line.units_per_case)
    const nextUnit = qty === null ? null : unit
    if (each === line.ordered_qty && nextUnit === line.ordered_unit && reason === line.not_ordered_reason) return
    const at = each ? dateInputToIso(groupTimes[line.vendor] || todayDateInput()) : null
    setSaveState((s) => ({ ...s, [line.id]: "saving" }))
    const result = await recordOrderLine({
      lineId: line.id,
      qty,
      unit: nextUnit,
      at,
      notes: line.notes,
      notOrderedReason: reason,
    })
    if (!result?.ok) {
      setSaveState((s) => ({ ...s, [line.id]: "error" }))
      toast.error(result?.error ?? "Could not save.")
      return
    }
    patchLine(line.id, {
      ordered_qty: each,
      ordered_unit: nextUnit,
      ordered_at: each ? at : null,
      not_ordered_reason: reason,
    })
    setSaveState((s) => ({ ...s, [line.id]: "saved" }))
  }

  function changeUnit(line: OrderLine, unit: OrderUnit) {
    setUnits((u) => ({ ...u, [line.id]: unit }))
    const raw = inputs[line.id] ?? ""
    if (raw.trim() !== "") void commitOrdered(line, raw, unit)
  }

  async function commitReceived(line: OrderLine, raw: string) {
    const qty = parseQty(raw)
    if (qty === "invalid") {
      setSaveState((s) => ({ ...s, [line.id]: "error" }))
      toast.error("Quantities must be whole numbers of 0 or more.")
      return
    }
    const each = qty === null ? null : toUnits(qty, line.ordered_unit ?? "each", line.units_per_case)
    if (each === line.received_qty) return
    const at = qty === null ? null : dateInputToIso(groupTimes[line.vendor] || todayDateInput())
    setSaveState((s) => ({ ...s, [line.id]: "saving" }))
    const result = await recordReceiptLine({ lineId: line.id, qty, at })
    if (!result?.ok) {
      setSaveState((s) => ({ ...s, [line.id]: "error" }))
      toast.error(result?.error ?? "Could not save.")
      return
    }
    patchLine(line.id, { received_qty: each, received_at: at, not_received_reason: null, not_received_note: null })
    setNotReceived((r) => ({ ...r, [line.id]: "" }))
    setNotReceivedNotes((n) => ({ ...n, [line.id]: "" }))
    setSaveState((s) => ({ ...s, [line.id]: "saved" }))
  }

  async function commitNotReceived(line: OrderLine, rawReason: string, rawNote: string) {
    const reason = (rawReason || null) as NotReceivedReason | null
    const note = reason === "other" ? rawNote.trim() : ""
    // "Other" waits for its short reason before saving.
    if (reason === "other" && !note) {
      setSaveState((s) => {
        const { [line.id]: _, ...rest } = s
        return rest
      })
      return
    }
    if (note.length > NOT_RECEIVED_NOTE_MAX) {
      setSaveState((s) => ({ ...s, [line.id]: "error" }))
      toast.error(`Reason must be ${NOT_RECEIVED_NOTE_MAX} characters or fewer.`)
      return
    }
    if (reason === line.not_received_reason && (reason !== "other" || note === (line.not_received_note ?? ""))) return
    const at = reason ? dateInputToIso(groupTimes[line.vendor] || todayDateInput()) : null
    setSaveState((s) => ({ ...s, [line.id]: "saving" }))
    const result = await recordLineNotReceived({ lineId: line.id, reason, note: note || null, at })
    if (!result?.ok) {
      setSaveState((s) => ({ ...s, [line.id]: "error" }))
      toast.error(result?.error ?? "Could not save.")
      return
    }
    patchLine(line.id, {
      not_received_reason: reason,
      not_received_note: reason === "other" ? note : null,
      received_qty: reason ? 0 : null,
      received_at: reason ? at : null,
    })
    setInputs((i) => ({ ...i, [line.id]: reason ? "0" : "" }))
    setSaveState((s) => ({ ...s, [line.id]: "saved" }))
  }

  /** Moves already-saved lines for a vendor to the newly chosen date. */
  async function applyGroupDate(vendor: string, value: string) {
    const at = dateInputToIso(value)
    if (!at) return
    for (const line of lines.filter((l) => l.vendor === vendor)) {
      const stamp = mode === "open" ? line.ordered_at : line.received_at
      if (!stamp || isoToDateInput(stamp) === value) continue
      const unit = line.ordered_unit ?? "each"
      const q = toOrderUnit((mode === "open" ? line.ordered_qty : line.received_qty) ?? 0, unit, line.units_per_case)
      if (mode === "open" && !line.ordered_qty) continue
      if (!line.not_received_reason && !Number.isInteger(q)) continue
      let result: { ok: boolean; error?: string } | undefined
      setSaveState((s) => ({ ...s, [line.id]: "saving" }))
      if (mode === "open") {
        result = await recordOrderLine({ lineId: line.id, qty: q, unit, at, notes: line.notes, notOrderedReason: null })
      } else if (line.not_received_reason) {
        result = await recordLineNotReceived({
          lineId: line.id,
          reason: line.not_received_reason,
          note: line.not_received_note,
          at,
        })
      } else {
        result = await recordReceiptLine({ lineId: line.id, qty: q, at })
      }
      if (!result?.ok) {
        setSaveState((s) => ({ ...s, [line.id]: "error" }))
        toast.error(result?.error ?? "Could not update the date.")
        return
      }
      patchLine(line.id, mode === "open" ? { ordered_at: at } : { received_at: at })
      setSaveState((s) => ({ ...s, [line.id]: "saved" }))
    }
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
                      {mode === "open" ? "Date ordered (blank = today)" : "Date received (blank = today)"}
                    </Label>
                    <Input
                      id={timeId}
                      type="date"
                      className="h-9 w-auto"
                      max={todayDateInput()}
                      value={groupTimes[vendor] ?? ""}
                      onChange={(e) => setGroupTimes((g) => ({ ...g, [vendor]: e.target.value }))}
                      onBlur={(e) => void applyGroupDate(vendor, e.currentTarget.value)}
                    />
                  </div>
                  {mode === "ordered" && receivable.length > 0 ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={anySaving}
                      onClick={() =>
                        fillGroup(
                          receivable.filter((l) => !l.received_at),
                          (l) => Number(displayValue(l.ordered_qty ?? 0, l.ordered_unit ?? "each", l.units_per_case)),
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
                  unit={mode === "open" ? (units[line.id] ?? initialUnit(line)) : (line.ordered_unit ?? "each")}
                  onUnitChange={(u) => changeUnit(line, u)}
                  state={saveState[line.id]}
                  onChange={(v) => setInputs((i) => ({ ...i, [line.id]: v }))}
                  onCommit={(v) => (mode === "open" ? commitOrdered(line, v) : commitReceived(line, v))}
                  reason={reasons[line.id] ?? ""}
                  onReasonChange={(r) => setReasons((rs) => ({ ...rs, [line.id]: r }))}
                  onReasonCommit={(r) => commitOrdered(line, inputs[line.id] ?? "", undefined, r)}
                  notReceived={notReceived[line.id] ?? ""}
                  onNotReceivedChange={(r) => {
                    setNotReceived((s) => ({ ...s, [line.id]: r }))
                    if (r !== "other") void commitNotReceived(line, r, "")
                  }}
                  notReceivedNote={notReceivedNotes[line.id] ?? ""}
                  onNotReceivedNoteChange={(n) => setNotReceivedNotes((s) => ({ ...s, [line.id]: n }))}
                  onNotReceivedNoteCommit={(n) => commitNotReceived(line, "other", n)}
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
              ? unrecorded > 0
                ? `${unrecorded} item${unrecorded === 1 ? "" : "s"} still need an ordered quantity. Enter 0 with a reason for anything not ordered.`
                : missingReason > 0
                  ? `${missingReason} item${missingReason === 1 ? "" : "s"} entered as 0 still need a reason.`
                  : "Every item has an ordered quantity."
              : unreceived === 0
                ? "Everything ordered has been received."
                : `${unreceived} of ${toReceive.length} ordered item${toReceive.length === 1 ? "" : "s"} not yet received.`}
          </p>
          <div className="flex flex-wrap gap-2">
            {mode === "open" ? (
              <Button
                disabled={unrecorded > 0 || missingReason > 0 || anySaving || pending}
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
  unit,
  onUnitChange,
  state,
  onChange,
  onCommit,
  reason,
  onReasonChange,
  onReasonCommit,
  notReceived,
  onNotReceivedChange,
  notReceivedNote,
  onNotReceivedNoteChange,
  onNotReceivedNoteCommit,
  onRemove,
}: {
  line: OrderLine
  mode: OrderStatus
  value: string
  unit: OrderUnit
  onUnitChange: (unit: OrderUnit) => void
  state: SaveState | undefined
  onChange: (v: string) => void
  onCommit: (v: string) => void
  reason: string
  onReasonChange: (v: string) => void
  onReasonCommit: (v: string) => void
  notReceived: string
  onNotReceivedChange: (v: string) => void
  notReceivedNote: string
  onNotReceivedNoteChange: (v: string) => void
  onNotReceivedNoteCommit: (v: string) => void
  onRemove?: () => void
}) {
  const reasonId = `reason-${line.id}`
  const inputId = `line-${line.id}`
  const notReceivedId = `not-received-${line.id}`
  const notReceivedNoteId = `not-received-note-${line.id}`
  const skipped = mode !== "open" && (line.ordered_qty ?? 0) === 0
  const isNotReceived = Boolean(notReceived || line.not_received_reason)
  const variance =
    !line.not_received_reason && line.received_qty !== null && line.ordered_qty !== null
      ? line.received_qty - line.ordered_qty
      : null
  const editable = mode === "open" || (mode === "ordered" && !skipped)
  const allowed = allowedOrderUnits(line.order_unit, line.units_per_case)
  const unitWord = unit === "case" && line.units_per_case > 1 ? "cases" : "each"
  const parsed = parseQty(value)
  const suggested = suggestedIn(line, unit)

  return (
    <li className={cn("flex flex-col gap-3 p-3 lg:flex-row lg:items-center lg:gap-6", skipped && "opacity-60")}>
      <div className="min-w-0 flex-1">
        <label htmlFor={editable ? inputId : undefined} className="block font-medium text-card-foreground">
          {line.product_name}
          {line.is_added_manually ? <span className="ml-2 text-xs font-normal text-muted-foreground">Added</span> : null}
        </label>
        <dl className="mt-1 flex flex-col text-sm leading-relaxed text-muted-foreground">
          <ProductDetail label="Brand" value={line.brand} />
          <ProductDetail label="Container" value={line.container_size} />
          <ProductDetail
            label="Case size"
            value={line.units_per_case > 1 ? `${line.units_per_case} per case` : "Single unit"}
          />
          <ProductDetail
            label="Order by"
            value={allowed.length === 2 ? "Case or each" : allowed[0] === "case" ? "Case only" : "Each only"}
          />
          <ProductDetail label="Item #" value={<span className="font-mono text-xs">{line.sku}</span>} />
        </dl>
      </div>

      <dl className="grid grid-cols-4 gap-3 text-sm lg:w-80">
        <Stat label="Par" value={line.par_level} />
        <Stat label="On hand" value={line.on_hand} />
        <Stat label="On order" value={line.on_order} />
        <Stat
          label="Suggested"
          value={suggested > 0 ? `${suggested} ${unit === "case" && line.units_per_case > 1 ? "cs" : "ea"}` : "—"}
          hint={line.suggested_qty > 0 && unit === "case" ? `need ${line.suggested_qty}` : undefined}
        />
      </dl>

      <div className="flex items-center gap-3 lg:w-72 lg:justify-end">
        {mode !== "open" ? (
          <div className="text-sm">
            <span className="block text-xs text-muted-foreground">Ordered</span>
            <span className="font-medium tabular-nums text-foreground">
              {skipped ? "Not ordered" : formatOrderQty(line.ordered_qty ?? 0, line.ordered_unit, line.units_per_case)}
            </span>
            {line.ordered_at ? (
              <span className="block text-xs text-muted-foreground">{formatDate(line.ordered_at)}</span>
            ) : null}
            {skipped && line.not_ordered_reason ? (
              <span className="block max-w-56 text-xs leading-relaxed text-muted-foreground">
                {line.not_ordered_reason}
              </span>
            ) : null}
          </div>
        ) : null}

        {editable ? (
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor={inputId} className="text-xs text-muted-foreground">
                {mode === "open" ? "Ordered" : "Received"} ({unitWord})
              </Label>
              {mode === "open" && allowed.length > 1 ? (
                <div role="radiogroup" aria-label={`Order ${line.product_name} by`} className="flex rounded-md border border-border p-0.5">
                  {allowed.map((u) => (
                    <button
                      key={u}
                      type="button"
                      role="radio"
                      aria-checked={unit === u}
                      onClick={() => unit !== u && onUnitChange(u)}
                      className={cn(
                        "rounded px-2 py-0.5 text-xs",
                        unit === u ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {u === "case" ? "Cases" : "Each"}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              <Input
                id={inputId}
                type="number"
                inputMode="numeric"
                min={0}
                step={1}
                placeholder="—"
                disabled={mode === "ordered" && isNotReceived}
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
            {mode === "open" && parsed === 0 ? (
              <div className="flex flex-col gap-1">
                <Label htmlFor={reasonId} className="text-xs text-muted-foreground">
                  Reason not ordered (required)
                </Label>
                <Input
                  id={reasonId}
                  required
                  aria-required
                  maxLength={500}
                  autoFocus={!reason && !line.not_ordered_reason}
                  placeholder="e.g. Out of stock at vendor"
                  value={reason}
                  onChange={(e) => onReasonChange(e.target.value)}
                  onBlur={(e) => onReasonCommit(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                      e.preventDefault()
                      e.currentTarget.blur()
                    }
                  }}
                  aria-invalid={!reason.trim() || undefined}
                  className={cn("h-9 w-full lg:w-56", !reason.trim() && "border-destructive")}
                />
              </div>
            ) : null}
            {unitWord === "cases" && typeof parsed === "number" && parsed > 0 ? (
              <span className="text-xs text-muted-foreground">= {parsed * line.units_per_case} ea</span>
            ) : null}
            {mode === "ordered" && variance !== null && variance !== 0 ? (
              <span className={cn("text-xs", variance < 0 ? "text-destructive" : "text-muted-foreground")}>
                {variance > 0 ? `+${variance}` : variance} ea vs ordered
              </span>
            ) : null}
            {mode === "ordered" && line.received_at ? (
              <span className="text-xs text-muted-foreground">
                {line.not_received_reason ? "Marked" : "Received"} {formatDate(line.received_at)}
              </span>
            ) : null}
            {mode === "ordered" ? (
              <div className="flex flex-col gap-1">
                <Label htmlFor={notReceivedId} className="text-xs text-muted-foreground">
                  Not received?
                </Label>
                <select
                  id={notReceivedId}
                  value={notReceived}
                  onChange={(e) => onNotReceivedChange(e.target.value)}
                  className={cn(
                    "h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground lg:w-56",
                    isNotReceived && "border-destructive/60",
                  )}
                >
                  <option value="">No, item was received</option>
                  {NOT_RECEIVED_REASONS.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </select>
                {notReceived === "other" ? (
                  <>
                    <Label htmlFor={notReceivedNoteId} className="sr-only">
                      Reason not received (required)
                    </Label>
                    <Input
                      id={notReceivedNoteId}
                      required
                      aria-required
                      maxLength={NOT_RECEIVED_NOTE_MAX}
                      autoFocus={!notReceivedNote}
                      placeholder="Why wasn't it received?"
                      value={notReceivedNote}
                      onChange={(e) => onNotReceivedNoteChange(e.target.value)}
                      onBlur={(e) => onNotReceivedNoteCommit(e.currentTarget.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                          e.preventDefault()
                          e.currentTarget.blur()
                        }
                      }}
                      aria-invalid={!notReceivedNote.trim() || undefined}
                      aria-describedby={`${notReceivedNoteId}-count`}
                      className={cn("h-9 w-full lg:w-56", !notReceivedNote.trim() && "border-destructive")}
                    />
                    <span id={`${notReceivedNoteId}-count`} className="text-right text-xs text-muted-foreground">
                      {notReceivedNote.length}/{NOT_RECEIVED_NOTE_MAX}
                    </span>
                  </>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : mode === "closed" && !skipped && line.not_received_reason ? (
          <div className="text-sm">
            <span className="block text-xs text-muted-foreground">Received</span>
            <span className="font-medium text-destructive">Not received</span>
            <span className="block max-w-56 text-xs leading-relaxed text-muted-foreground">
              {notReceivedLabel(line.not_received_reason, line.not_received_note)}
            </span>
            <span className="block text-xs text-muted-foreground">{formatDate(line.received_at)}</span>
          </div>
        ) : mode === "closed" && !skipped ? (
          <div className="text-sm">
            <span className="block text-xs text-muted-foreground">Received</span>
            <span className="font-medium tabular-nums text-foreground">
              {formatOrderQty(line.received_qty ?? 0, line.ordered_unit, line.units_per_case)}
            </span>
            <span className="block text-xs text-muted-foreground">{formatDate(line.received_at)}</span>
            {variance ? (
              <span className={cn("block text-xs", variance < 0 ? "text-destructive" : "text-muted-foreground")}>
                {variance > 0 ? `+${variance}` : variance} ea vs ordered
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
  { status: "ordered", label: "Receive", detail: "Record quantity and date received" },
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
