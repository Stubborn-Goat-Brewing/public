"use client"

import { useState, useTransition } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { saveItemSetup } from "@/app/admin/inventory/setup-actions"
import {
  COUNT_METHODS,
  COUNT_METHOD_LABELS,
  FREQUENCIES,
  FREQUENCY_LABELS,
  ITEM_KINDS,
  ITEM_KIND_LABELS,
  type Frequency,
  type ItemKind,
} from "@/lib/inventory/item-setup"
import { BASE_UNITS, UNIT_CATALOG, type BaseUnit, type CountMethod } from "@/lib/inventory/units"

export interface ItemSetupValues {
  productId: string
  categoryId: number | null
  subcategoryId: number | null
  itemKind: ItemKind
  baseUnit: BaseUnit
  countMethod: CountMethod
  countUnitId: string | null
  countFrequency: Frequency | null
  isPerishable: boolean
  trackReceivedDate: boolean
  trackOpenedDate: boolean
  trackExpiryDate: boolean
  shelfLifeDaysAfterReceipt: number | null
  shelfLifeDaysAfterOpening: number | null
  expiryWarningDays: number
  barcode: string | null
}

export type ItemSetupFieldValues = Omit<ItemSetupValues, "productId">

export type UnitOption = { id: string; name: string; is_count_unit: boolean }

/** Starting values for a new item, matching the bar_products column defaults. */
export const NEW_ITEM_SETUP: ItemSetupFieldValues = {
  categoryId: null,
  subcategoryId: null,
  itemKind: "consumable",
  baseUnit: "each",
  countMethod: "units",
  countUnitId: null,
  countFrequency: null,
  isPerishable: false,
  trackReceivedDate: false,
  trackOpenedDate: false,
  trackExpiryDate: false,
  shelfLifeDaysAfterReceipt: null,
  shelfLifeDaysAfterOpening: null,
  expiryWarningDays: 2,
  barcode: null,
}

export interface CategoryOption {
  id: number
  name: string
  default_frequency: Frequency
  is_active: boolean
  subcategories: { id: number; name: string; code: string; is_active: boolean; frequency_override: Frequency | null }[]
}

const NONE = "none"

export function ItemSetupForm({
  initial,
  categories,
  units,
  baseUnitLocked,
}: {
  initial: ItemSetupValues
  categories: CategoryOption[]
  units: UnitOption[]
  baseUnitLocked: boolean
}) {
  const [v, setV] = useState(initial)
  const [pending, start] = useTransition()

  function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!v.categoryId) return void toast.error("Choose a category.")
    start(async () => {
      const result = await saveItemSetup(v)
      if (!result.ok) return void toast.error(result.error ?? "Couldn't save.")
      toast.success("Item setup saved.")
    })
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-6 rounded-lg border border-border bg-card p-4 sm:p-5">
      <ItemSetupFields
        value={v}
        onChange={(patch) => setV((p) => ({ ...p, ...patch }))}
        categories={categories}
        units={units}
        baseUnitLocked={baseUnitLocked}
        initialCategoryId={initial.categoryId}
        initialSubcategoryId={initial.subcategoryId}
      />

      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save item setup"}
        </Button>
      </div>
    </form>
  )
}

/** Classification, counting, and dating fields shared by the item setup form and the Add product dialog. */
export function ItemSetupFields({
  value: v,
  onChange,
  categories,
  units,
  baseUnitLocked,
  initialCategoryId = null,
  initialSubcategoryId = null,
}: {
  value: ItemSetupFieldValues
  onChange: (patch: Partial<ItemSetupFieldValues>) => void
  categories: CategoryOption[]
  units: UnitOption[]
  baseUnitLocked: boolean
  initialCategoryId?: number | null
  initialSubcategoryId?: number | null
}) {
  const set = <K extends keyof ItemSetupFieldValues>(key: K, value: ItemSetupFieldValues[K]) =>
    onChange({ [key]: value } as Partial<ItemSetupFieldValues>)

  const category = categories.find((c) => c.id === v.categoryId)
  const subcategory = category?.subcategories.find((s) => s.id === v.subcategoryId)
  const inheritedFrequency = subcategory?.frequency_override ?? category?.default_frequency ?? "weekly"
  const days = (value: string) => (value === "" ? null : Math.max(0, Math.trunc(Number(value)) || 0))

  return (
    <>
      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-3 text-sm font-medium text-foreground">Classification</legend>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="item-category">Category</Label>
          <Select
            value={v.categoryId ? String(v.categoryId) : undefined}
            onValueChange={(val) => onChange({ categoryId: Number(val), subcategoryId: null })}
          >
            <SelectTrigger id="item-category">
              <SelectValue placeholder="Choose a category" />
            </SelectTrigger>
            <SelectContent>
              {categories
                .filter((c) => c.is_active || c.id === initialCategoryId)
                .map((c) => (
                  <SelectItem key={c.id} value={String(c.id)}>
                    {c.name}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="item-subcategory">Subcategory</Label>
          <Select
            value={v.subcategoryId ? String(v.subcategoryId) : NONE}
            onValueChange={(val) => set("subcategoryId", val === NONE ? null : Number(val))}
            disabled={!category}
          >
            <SelectTrigger id="item-subcategory">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>None</SelectItem>
              {(category?.subcategories ?? [])
                .filter((s) => s.is_active || s.id === initialSubcategoryId)
                .map((s) => (
                  <SelectItem key={s.id} value={String(s.id)}>
                    {s.name}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="item-kind">Type</Label>
          <Select
            value={v.itemKind}
            onValueChange={(val) =>
              onChange(val === "reusable" ? { itemKind: "reusable", isPerishable: false } : { itemKind: val as ItemKind })
            }
          >
            <SelectTrigger id="item-kind">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ITEM_KINDS.map((k) => (
                <SelectItem key={k} value={k}>
                  {ITEM_KIND_LABELS[k]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="item-barcode">Barcode</Label>
          <Input
            id="item-barcode"
            value={v.barcode ?? ""}
            inputMode="numeric"
            autoComplete="off"
            maxLength={64}
            placeholder="UPC or EAN"
            onChange={(e) => set("barcode", e.target.value.trim() || null)}
          />
        </div>
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-3 text-sm font-medium text-foreground">Counting</legend>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="item-base-unit">Base unit</Label>
          <Select value={v.baseUnit} onValueChange={(val) => set("baseUnit", val as BaseUnit)} disabled={baseUnitLocked}>
            <SelectTrigger id="item-base-unit" aria-describedby="item-base-unit-hint">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {BASE_UNITS.map((u) => (
                <SelectItem key={u} value={u}>
                  {UNIT_CATALOG[u].label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p id="item-base-unit-hint" className="text-xs leading-relaxed text-muted-foreground">
            {baseUnitLocked
              ? "Locked because this item has stock history recorded in this unit."
              : "Stock is stored in this unit. Packs and containers below convert to it."}
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="item-method">Count method</Label>
          <Select value={v.countMethod} onValueChange={(val) => set("countMethod", val as CountMethod)}>
            <SelectTrigger id="item-method">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {COUNT_METHODS.map((m) => (
                <SelectItem key={m} value={m}>
                  {COUNT_METHOD_LABELS[m]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="item-count-unit">Default count unit</Label>
          <Select
            value={v.countUnitId ?? NONE}
            onValueChange={(val) => set("countUnitId", val === NONE ? null : val)}
          >
            <SelectTrigger id="item-count-unit">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>{UNIT_CATALOG[v.baseUnit].label} (base unit)</SelectItem>
              {units
                .filter((u) => u.is_count_unit)
                .map((u) => (
                  <SelectItem key={u.id} value={u.id}>
                    {u.name}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="item-frequency">Count frequency</Label>
          <Select
            value={v.countFrequency ?? NONE}
            onValueChange={(val) => set("countFrequency", val === NONE ? null : (val as Frequency))}
          >
            <SelectTrigger id="item-frequency">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>Default ({FREQUENCY_LABELS[inheritedFrequency].toLowerCase()})</SelectItem>
              {FREQUENCIES.map((f) => (
                <SelectItem key={f} value={f}>
                  {FREQUENCY_LABELS[f]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-4">
        <legend className="mb-3 text-sm font-medium text-foreground">Dates and expiry</legend>
        <div className="flex items-center gap-3">
          <Switch
            id="item-perishable"
            checked={v.isPerishable}
            disabled={v.itemKind === "reusable"}
            onCheckedChange={(c) => set("isPerishable", c)}
          />
          <Label htmlFor="item-perishable">
            Perishable
            {v.itemKind === "reusable" ? (
              <span className="ml-2 text-xs font-normal text-muted-foreground">Not available for reusable items</span>
            ) : null}
          </Label>
        </div>
        {v.isPerishable ? (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap gap-x-6 gap-y-3">
              {(
                [
                  ["trackReceivedDate", "Track received date"],
                  ["trackOpenedDate", "Track opened date"],
                  ["trackExpiryDate", "Track printed expiry date"],
                ] as const
              ).map(([key, label]) => (
                <div key={key} className="flex items-center gap-2">
                  <Switch id={`item-${key}`} checked={v[key]} onCheckedChange={(c) => set(key, c)} />
                  <Label htmlFor={`item-${key}`}>{label}</Label>
                </div>
              ))}
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="item-life-receipt">Good for (days after receipt)</Label>
                <Input
                  id="item-life-receipt"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={3650}
                  value={v.shelfLifeDaysAfterReceipt ?? ""}
                  onChange={(e) => set("shelfLifeDaysAfterReceipt", days(e.target.value))}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="item-life-opening">Good for (days after opening)</Label>
                <Input
                  id="item-life-opening"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={3650}
                  value={v.shelfLifeDaysAfterOpening ?? ""}
                  onChange={(e) => set("shelfLifeDaysAfterOpening", days(e.target.value))}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="item-warning">Warn this many days before</Label>
                <Input
                  id="item-warning"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={365}
                  value={v.expiryWarningDays}
                  onChange={(e) => set("expiryWarningDays", Math.min(365, days(e.target.value) ?? 0))}
                />
              </div>
            </div>
          </div>
        ) : null}
      </fieldset>
    </>
  )
}
