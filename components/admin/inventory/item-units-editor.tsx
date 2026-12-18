"use client"

import { useState, useTransition } from "react"
import { Plus, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { deleteItemUnit, saveItemUnit } from "@/app/admin/inventory/setup-actions"
import { WEIGHT_UNITS } from "@/lib/inventory/item-setup"
import { UNIT_CATALOG, type BaseUnit } from "@/lib/inventory/units"

export interface ItemUnitRow {
  id: string
  name: string
  factor: number
  is_purchase_unit: boolean
  is_count_unit: boolean
  weight_unit: (typeof WEIGHT_UNITS)[number] | null
  tare_weight: number | null
  full_weight: number | null
  sort_order: number
}

const NONE = "none"

export function ItemUnitsEditor({
  productId,
  baseUnit,
  units,
}: {
  productId: string
  baseUnit: BaseUnit
  units: ItemUnitRow[]
}) {
  const [adding, setAdding] = useState(false)
  const baseLabel = UNIT_CATALOG[baseUnit].label

  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
        {units.length === 0 ? (
          <li className="p-4 text-sm text-muted-foreground">
            No packs or containers yet. Everything is counted in {baseLabel}.
          </li>
        ) : null}
        {units.map((u) => (
          <li key={u.id} className="p-4">
            <UnitRow productId={productId} baseLabel={baseLabel} initial={u} />
          </li>
        ))}
      </ul>
      {adding ? (
        <div className="rounded-lg border border-dashed border-border bg-card p-4">
          <UnitRow
            productId={productId}
            baseLabel={baseLabel}
            initial={{
              id: "",
              name: "",
              factor: 1,
              is_purchase_unit: false,
              is_count_unit: true,
              weight_unit: null,
              tare_weight: null,
              full_weight: null,
              sort_order: units.length + 1,
            }}
            onDone={() => setAdding(false)}
          />
        </div>
      ) : (
        <Button variant="outline" className="self-start bg-transparent" onClick={() => setAdding(true)}>
          <Plus className="size-4" aria-hidden="true" />
          Add unit
        </Button>
      )}
    </div>
  )
}

function numOrNull(value: string) {
  if (value.trim() === "") return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function UnitRow({
  productId,
  baseLabel,
  initial,
  onDone,
}: {
  productId: string
  baseLabel: string
  initial: ItemUnitRow
  onDone?: () => void
}) {
  const [d, setD] = useState(initial)
  const [factorText, setFactorText] = useState(String(initial.factor))
  const [pending, start] = useTransition()
  const isNew = initial.id === ""
  const prefix = `unit-${isNew ? "new" : initial.id}`
  const hasScale = d.weight_unit !== null

  function submit(e: React.FormEvent) {
    e.preventDefault()
    const factor = Number(factorText)
    if (!Number.isFinite(factor) || factor <= 0) return void toast.error(`Enter how many ${baseLabel} are in one ${d.name || "unit"}.`)
    start(async () => {
      const result = await saveItemUnit({
        id: isNew ? null : d.id,
        productId,
        name: d.name,
        factor,
        isPurchaseUnit: d.is_purchase_unit,
        isCountUnit: d.is_count_unit,
        weightUnit: d.weight_unit,
        tareWeight: hasScale ? d.tare_weight : null,
        fullWeight: hasScale ? d.full_weight : null,
        sortOrder: d.sort_order,
      })
      if (!result.ok) return void toast.error(result.error ?? "Couldn't save.")
      toast.success(isNew ? "Unit added." : "Unit saved.")
      onDone?.()
    })
  }

  function remove() {
    if (!confirm(`Remove the "${initial.name}" unit? Past counts and orders keep their quantities.`)) return
    start(async () => {
      const result = await deleteItemUnit({ id: initial.id, productId })
      if (!result.ok) return void toast.error(result.error ?? "Couldn't remove.")
      toast.success("Unit removed.")
    })
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
        <div className="flex min-w-32 flex-1 flex-col gap-1.5">
          <Label htmlFor={`${prefix}-name`}>Name</Label>
          <Input
            id={`${prefix}-name`}
            value={d.name}
            maxLength={40}
            required
            placeholder="case, bottle, keg…"
            onChange={(e) => setD({ ...d, name: e.target.value })}
          />
        </div>
        <div className="flex w-full flex-col gap-1.5 sm:w-40">
          <Label htmlFor={`${prefix}-factor`}>{`${baseLabel} per unit`}</Label>
          <Input
            id={`${prefix}-factor`}
            type="number"
            inputMode="decimal"
            step="any"
            min={0}
            value={factorText}
            required
            onChange={(e) => setFactorText(e.target.value)}
          />
        </div>
        <div className="flex h-9 items-center gap-2">
          <Switch
            id={`${prefix}-count`}
            checked={d.is_count_unit}
            onCheckedChange={(c) => setD({ ...d, is_count_unit: c })}
          />
          <Label htmlFor={`${prefix}-count`}>Count in</Label>
        </div>
        <div className="flex h-9 items-center gap-2">
          <Switch
            id={`${prefix}-buy`}
            checked={d.is_purchase_unit}
            onCheckedChange={(c) => setD({ ...d, is_purchase_unit: c })}
          />
          <Label htmlFor={`${prefix}-buy`}>Buy in</Label>
        </div>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
        <div className="flex w-full flex-col gap-1.5 sm:w-40">
          <Label htmlFor={`${prefix}-scale`}>Weigh on a scale</Label>
          <Select
            value={d.weight_unit ?? NONE}
            onValueChange={(val) =>
              setD({ ...d, weight_unit: val === NONE ? null : (val as ItemUnitRow["weight_unit"]) })
            }
          >
            <SelectTrigger id={`${prefix}-scale`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>No</SelectItem>
              {WEIGHT_UNITS.map((w) => (
                <SelectItem key={w} value={w}>
                  {`Yes, in ${UNIT_CATALOG[w].label}`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {hasScale ? (
          <>
            <div className="flex w-full flex-col gap-1.5 sm:w-32">
              <Label htmlFor={`${prefix}-tare`}>Empty weight</Label>
              <Input
                id={`${prefix}-tare`}
                type="number"
                inputMode="decimal"
                step="any"
                min={0}
                value={d.tare_weight ?? ""}
                onChange={(e) => setD({ ...d, tare_weight: numOrNull(e.target.value) })}
              />
            </div>
            <div className="flex w-full flex-col gap-1.5 sm:w-32">
              <Label htmlFor={`${prefix}-full`}>Full weight</Label>
              <Input
                id={`${prefix}-full`}
                type="number"
                inputMode="decimal"
                step="any"
                min={0}
                value={d.full_weight ?? ""}
                onChange={(e) => setD({ ...d, full_weight: numOrNull(e.target.value) })}
              />
            </div>
          </>
        ) : null}
        <div className="flex gap-2 sm:ml-auto">
          {!isNew ? (
            <Button type="button" variant="ghost" size="icon" onClick={remove} disabled={pending}>
              <Trash2 className="size-4" aria-hidden="true" />
              <span className="sr-only">{`Remove ${initial.name}`}</span>
            </Button>
          ) : null}
          <Button type="submit" variant={isNew ? "default" : "outline"} disabled={pending}>
            {pending ? "Saving…" : isNew ? "Add" : "Save"}
          </Button>
          {onDone ? (
            <Button type="button" variant="ghost" onClick={onDone}>
              Cancel
            </Button>
          ) : null}
        </div>
      </div>
    </form>
  )
}
