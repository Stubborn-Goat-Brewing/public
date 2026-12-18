"use client"

import { useMemo, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { changeStockCondition, recordStockMovement, recordStockTransfer } from "@/app/admin/inventory/stock-actions"
import {
  CONDITIONS,
  CONDITION_LABELS,
  CONSUMABLE_ONLY,
  DECREASE_LABELS,
  DECREASE_TYPES,
  NEEDS_REASON,
  type DecreaseType,
  type StockCondition,
} from "@/lib/inventory/stock"
import { UNIT_CATALOG, formatBase, round } from "@/lib/inventory/units"
import type { StockArea, StockItem, StockLocation } from "@/components/admin/inventory/stock-table"

export type MovementMode = "decrease" | "transfer" | "return" | "condition" | "correction"

const NO_AREA = "none"

const TITLES: Record<MovementMode, string> = {
  decrease: "Record a stock decrease",
  transfer: "Transfer stock",
  return: "Return to supplier",
  condition: "Change stock condition",
  correction: "Correct stock",
}

export function StockMovementDialog({
  item,
  mode,
  locations,
  areas,
  defaultLocationId,
  onClose,
}: {
  item: StockItem
  mode: MovementMode
  locations: StockLocation[]
  areas: StockArea[]
  defaultLocationId: number | null
  onClose: () => void
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [idempotencyKey] = useState(() => crypto.randomUUID())
  const [error, setError] = useState<string | null>(null)

  const decreaseTypes = useMemo(
    () =>
      DECREASE_TYPES.filter(
        (t) => t !== "supplier_return" && (item.kind === "consumable" || !CONSUMABLE_ONLY.includes(t)),
      ),
    [item.kind],
  )

  const [type, setType] = useState<DecreaseType>(mode === "return" ? "supplier_return" : decreaseTypes[0])
  const [locationId, setLocationId] = useState<string>(defaultLocationId ? String(defaultLocationId) : "")
  const [areaId, setAreaId] = useState<string>(NO_AREA)
  const [toLocationId, setToLocationId] = useState<string>(defaultLocationId ? String(defaultLocationId) : "")
  const [toAreaId, setToAreaId] = useState<string>(NO_AREA)
  const [fromCondition, setFromCondition] = useState<StockCondition>("usable")
  const [toCondition, setToCondition] = useState<StockCondition>("damaged")
  const [direction, setDirection] = useState<"add" | "remove">("remove")
  const [qty, setQty] = useState("")
  const [unitName, setUnitName] = useState<string>(item.units.find((u) => u.factor > 1)?.name ?? "")
  const [reason, setReason] = useState("")
  const [notes, setNotes] = useState("")

  const unitOptions = [
    { value: "", label: UNIT_CATALOG[item.baseUnit].label, factor: 1 },
    ...item.units.filter((u) => u.factor !== 1).map((u) => ({ value: u.name, label: u.name, factor: u.factor })),
  ]
  const factor = unitOptions.find((u) => u.value === unitName)?.factor ?? 1
  const qtyNumber = Number(qty)
  const qtyBase = qty.trim() && Number.isFinite(qtyNumber) && qtyNumber > 0 ? round(qtyNumber * factor) : null

  const ctx = { baseUnit: item.baseUnit, units: item.units }
  const siteBalance = (loc: number, condition: StockCondition) =>
    item.balances.filter((b) => b.locationId === loc && b.condition === condition).reduce((s, b) => s + b.qtyBase, 0)

  const sourceCondition: StockCondition = mode === "condition" ? fromCondition : "usable"
  const available = locationId ? siteBalance(Number(locationId), sourceCondition) : 0
  const areasFor = (loc: string) => areas.filter((a) => String(a.location_id) === loc)
  const reasonRequired =
    mode === "correction" || mode === "condition" || (mode === "decrease" && NEEDS_REASON.includes(type))

  function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    if (!locationId) return setError("Choose a location.")
    if (qtyBase === null) return setError("Enter a quantity greater than zero.")
    if (reasonRequired && !reason.trim() && !(mode === "decrease" && notes.trim())) {
      return setError(mode === "decrease" ? "Enter a reason or note." : "Enter a reason.")
    }
    const area = areaId === NO_AREA ? null : areaId
    startTransition(async () => {
      let result
      if (mode === "transfer") {
        if (!toLocationId) return setError("Choose a destination.")
        result = await recordStockTransfer({
          productId: item.id,
          fromLocationId: Number(locationId),
          fromAreaId: area,
          toLocationId: Number(toLocationId),
          toAreaId: toAreaId === NO_AREA ? null : toAreaId,
          qtyBase,
          notes,
          idempotencyKey,
        })
      } else if (mode === "condition") {
        result = await changeStockCondition({
          productId: item.id,
          locationId: Number(locationId),
          areaId: area,
          from: fromCondition,
          to: toCondition,
          qtyBase,
          reason,
          notes,
          idempotencyKey,
        })
      } else if (mode === "correction") {
        result = await recordStockMovement({
          type: "correction",
          productId: item.id,
          locationId: Number(locationId),
          areaId: area,
          qtyBase: direction === "add" ? qtyBase : -qtyBase,
          reason,
          notes,
          idempotencyKey,
        })
      } else {
        result = await recordStockMovement({
          type,
          productId: item.id,
          locationId: Number(locationId),
          areaId: area,
          qtyBase,
          reason,
          notes,
          idempotencyKey,
        })
      }
      if (!result.ok) {
        setError(result.error ?? "Could not save.")
        return
      }
      toast.success("Stock updated")
      router.refresh()
      onClose()
    })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{TITLES[mode]}</DialogTitle>
          <DialogDescription>{item.name}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          {mode === "decrease" ? (
            <Field label="Type" id="mv-type">
              <Select value={type} onValueChange={(v) => setType(v as DecreaseType)}>
                <SelectTrigger id="mv-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {decreaseTypes.map((t) => (
                    <SelectItem key={t} value={t}>
                      {DECREASE_LABELS[t]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={mode === "transfer" ? "From location" : "Location"} id="mv-location">
              <Select
                value={locationId}
                onValueChange={(v) => {
                  setLocationId(v)
                  setAreaId(NO_AREA)
                }}
              >
                <SelectTrigger id="mv-location">
                  <SelectValue placeholder="Choose" />
                </SelectTrigger>
                <SelectContent>
                  {locations.map((l) => (
                    <SelectItem key={l.id} value={String(l.id)}>
                      {l.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label={mode === "transfer" ? "From area" : "Area"} id="mv-area">
              <AreaSelect id="mv-area" value={areaId} onChange={setAreaId} areas={areasFor(locationId)} />
            </Field>
          </div>

          {mode === "transfer" ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="To location" id="mv-to-location">
                <Select
                  value={toLocationId}
                  onValueChange={(v) => {
                    setToLocationId(v)
                    setToAreaId(NO_AREA)
                  }}
                >
                  <SelectTrigger id="mv-to-location">
                    <SelectValue placeholder="Choose" />
                  </SelectTrigger>
                  <SelectContent>
                    {locations.map((l) => (
                      <SelectItem key={l.id} value={String(l.id)}>
                        {l.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field label="To area" id="mv-to-area">
                <AreaSelect id="mv-to-area" value={toAreaId} onChange={setToAreaId} areas={areasFor(toLocationId)} />
              </Field>
            </div>
          ) : null}

          {mode === "condition" ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="From condition" id="mv-from-cond">
                <ConditionSelect id="mv-from-cond" value={fromCondition} onChange={setFromCondition} />
              </Field>
              <Field label="To condition" id="mv-to-cond">
                <ConditionSelect id="mv-to-cond" value={toCondition} onChange={setToCondition} />
              </Field>
            </div>
          ) : null}

          {mode === "correction" ? (
            <Field label="Direction" id="mv-direction">
              <Select value={direction} onValueChange={(v) => setDirection(v as "add" | "remove")}>
                <SelectTrigger id="mv-direction">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="remove">Remove stock</SelectItem>
                  <SelectItem value="add">Add stock</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          ) : null}

          <div className="grid grid-cols-[1fr_auto] gap-2">
            <Field label="Quantity" id="mv-qty">
              <Input
                id="mv-qty"
                inputMode="decimal"
                value={qty}
                onChange={(e) => setQty(e.target.value)}
                autoComplete="off"
                required
              />
            </Field>
            <Field label="Unit" id="mv-unit">
              <Select value={unitName || "__base"} onValueChange={(v) => setUnitName(v === "__base" ? "" : v)}>
                <SelectTrigger id="mv-unit" className="w-32">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {unitOptions.map((u) => (
                    <SelectItem key={u.value || "__base"} value={u.value || "__base"}>
                      {u.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
          <p className="-mt-2 text-xs text-muted-foreground">
            {locationId
              ? `${formatBase(available, ctx)} ${CONDITION_LABELS[sourceCondition].toLowerCase()} on hand here`
              : "Choose a location to see what is on hand."}
            {qtyBase !== null && factor !== 1 ? ` · ${formatBase(qtyBase, ctx)} entered` : null}
          </p>

          <Field label={reasonRequired ? "Reason" : "Reason (optional)"} id="mv-reason">
            <Input id="mv-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} />
          </Field>
          <Field label="Notes (optional)" id="mv-notes">
            <Textarea id="mv-notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} rows={2} />
          </Field>

          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function Field({ label, id, children }: { label: string; id: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  )
}

function AreaSelect({
  id,
  value,
  onChange,
  areas,
}: {
  id: string
  value: string
  onChange: (v: string) => void
  areas: StockArea[]
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NO_AREA}>Unassigned</SelectItem>
        {areas.map((a) => (
          <SelectItem key={a.id} value={a.id}>
            {a.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function ConditionSelect({
  id,
  value,
  onChange,
}: {
  id: string
  value: StockCondition
  onChange: (v: StockCondition) => void
}) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as StockCondition)}>
      <SelectTrigger id={id}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {CONDITIONS.map((c) => (
          <SelectItem key={c} value={c}>
            {CONDITION_LABELS[c]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
