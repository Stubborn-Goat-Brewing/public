"use client"

import { useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  dimensionOf,
  entryToBase,
  formatBase,
  UNIT_CATALOG,
  UnitConversionError,
  type BaseUnit,
  type CountEntry,
  type CountMethod,
  type ItemContext,
} from "@/lib/inventory/units"

export interface EntryItem extends ItemContext {
  method: CountMethod
  countUnitName: string | null
}

type Fields = Record<string, string>

const num = (v: string | undefined) => (v === undefined || v.trim() === "" ? undefined : Number(v))

function containerUnit(item: EntryItem) {
  return (
    item.units.find((u) => u.name === item.countUnitName) ??
    [...item.units].sort((a, b) => a.factor - b.factor).find((u) => u.factor > 1) ??
    null
  )
}

function packUnits(item: EntryItem) {
  return [...item.units].filter((u) => u.factor > 1).sort((a, b) => b.factor - a.factor)
}

function fieldsFromEntry(entry: CountEntry | null, item: EntryItem): Fields {
  if (!entry || entry.kind === "zero") return {}
  switch (entry.kind) {
    case "units":
      return { qty: String(entry.qty) }
    case "packs":
      return Object.fromEntries([
        ...entry.packs.map((p) => [`pack:${p.unitName}`, String(p.qty)]),
        ["loose", entry.loose === undefined ? "" : String(entry.loose)],
      ])
    case "partial":
      return { sealed: String(entry.sealed), partial: String(entry.partial ?? 0) }
    case "weight":
      return {
        sealed: entry.sealed === undefined ? "" : String(entry.sealed),
        gross: entry.grossWeight === undefined ? "" : String(entry.grossWeight),
        weightUnit: entry.weightUnit,
      }
    case "volume":
      return { qty: String(entry.qty), unit: entry.unit }
  }
  void item
}

/** Builds the entry for the item's method; returns null when nothing has been entered. */
function buildEntry(fields: Fields, item: EntryItem): CountEntry | null {
  const container = containerUnit(item)
  switch (item.method) {
    case "packs": {
      const packs = packUnits(item)
        .map((u) => ({ unitName: u.name, qty: num(fields[`pack:${u.name}`]) }))
        .filter((p): p is { unitName: string; qty: number } => p.qty !== undefined)
      const loose = num(fields.loose)
      if (packs.length === 0 && loose === undefined) return null
      return { kind: "packs", packs, loose }
    }
    case "partial":
    case "keg": {
      if (!container) return fields.qty ? { kind: "units", qty: Number(fields.qty) } : null
      const sealed = num(fields.sealed)
      const partial = num(fields.partial)
      if (sealed === undefined && !partial) return null
      return { kind: "partial", unitName: container.name, sealed: sealed ?? 0, partial: partial || undefined }
    }
    case "weight": {
      const sealed = num(fields.sealed)
      const gross = num(fields.gross)
      if (sealed === undefined && gross === undefined) return null
      const weightUnit = (fields.weightUnit as BaseUnit) || container?.weightUnit || "lb"
      const tared = container?.tareWeight != null && container?.fullWeight != null
      return { kind: "weight", unitName: tared ? container!.name : undefined, sealed, grossWeight: gross, weightUnit }
    }
    case "volume": {
      const qty = num(fields.qty)
      if (qty === undefined) return null
      return { kind: "volume", qty, unit: (fields.unit as BaseUnit) || item.baseUnit }
    }
    default: {
      const qty = num(fields.qty)
      return qty === undefined ? null : { kind: "units", qty }
    }
  }
}

export function CountEntryForm({
  item,
  initial,
  label,
  saving,
  onSave,
  onCancel,
}: {
  item: EntryItem
  initial: CountEntry | null
  label: string
  saving: boolean
  onSave: (entry: CountEntry | null) => void
  onCancel: () => void
}) {
  const [fields, setFields] = useState<Fields>(() => fieldsFromEntry(initial, item))
  const set = (key: string, value: string) => setFields((f) => ({ ...f, [key]: value }))
  const container = containerUnit(item)
  const baseLabel = UNIT_CATALOG[item.baseUnit].label

  const preview = useMemo(() => {
    const entry = buildEntry(fields, item)
    if (!entry) return { entry: null, total: null as number | null, error: null as string | null }
    try {
      return { entry, total: entryToBase(entry, item), error: null }
    } catch (e) {
      return { entry, total: null, error: e instanceof UnitConversionError ? e.message : "Check the numbers entered." }
    }
  }, [fields, item])

  function submit(e: React.FormEvent) {
    e.preventDefault()
    if (preview.error || !preview.entry) return
    onSave(preview.entry)
  }

  const numberField = (key: string, text: string, opts: { step?: string; autoFocus?: boolean } = {}) => (
    <div className="flex min-w-24 flex-1 flex-col gap-1.5">
      <Label htmlFor={`${label}-${key}`} className="text-xs text-muted-foreground">
        {text}
      </Label>
      <Input
        id={`${label}-${key}`}
        type="number"
        inputMode="decimal"
        min={0}
        step={opts.step ?? "any"}
        autoFocus={opts.autoFocus}
        value={fields[key] ?? ""}
        onChange={(e) => set(key, e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        className="h-11 text-center text-lg tabular-nums"
      />
    </div>
  )

  let body: React.ReactNode
  switch (item.method) {
    case "packs":
      body = (
        <div className="flex flex-wrap gap-3">
          {packUnits(item).map((u, i) =>
            numberField(`pack:${u.name}`, `${u.name} (${u.factor} ${baseLabel})`, { step: "1", autoFocus: i === 0 }),
          )}
          {numberField("loose", `Loose ${baseLabel}`)}
        </div>
      )
      break
    case "partial":
    case "keg":
      body = container ? (
        <div className="flex flex-col gap-4">
          {numberField("sealed", `Full ${container.name}s`, { step: "1", autoFocus: true })}
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span id={`${label}-partial-label`}>Open {container.name}</span>
              <span className="tabular-nums text-foreground">{Math.round(Number(fields.partial ?? 0) * 100)}%</span>
            </div>
            <input
              type="range"
              aria-labelledby={`${label}-partial-label`}
              min={0}
              max={1}
              step={0.1}
              value={Number(fields.partial ?? 0)}
              onChange={(e) => set("partial", e.target.value)}
              className="h-11 w-full accent-primary"
            />
          </div>
        </div>
      ) : (
        numberField("qty", `Quantity (${baseLabel})`, { autoFocus: true })
      )
      break
    case "weight": {
      const tared = container?.tareWeight != null && container?.fullWeight != null
      const weightUnits = (Object.keys(UNIT_CATALOG) as BaseUnit[]).filter((u) => dimensionOf(u) === "weight")
      body = (
        <div className="flex flex-wrap items-end gap-3">
          {tared ? numberField("sealed", `Full ${container!.name}s`, { step: "1", autoFocus: true }) : null}
          {numberField("gross", tared ? `Open ${container!.name} weight` : "Weight", { autoFocus: !tared })}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${label}-wu`} className="text-xs text-muted-foreground">
              Unit
            </Label>
            <select
              id={`${label}-wu`}
              value={fields.weightUnit || container?.weightUnit || "lb"}
              onChange={(e) => set("weightUnit", e.target.value)}
              className="h-11 rounded-md border border-input bg-background px-3 text-sm"
            >
              {weightUnits.map((u) => (
                <option key={u} value={u}>
                  {UNIT_CATALOG[u].label}
                </option>
              ))}
            </select>
          </div>
        </div>
      )
      break
    }
    case "volume": {
      const volumeUnits = (Object.keys(UNIT_CATALOG) as BaseUnit[]).filter(
        (u) => dimensionOf(u) === dimensionOf(item.baseUnit),
      )
      body = (
        <div className="flex flex-wrap items-end gap-3">
          {numberField("qty", "Amount", { autoFocus: true })}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${label}-vu`} className="text-xs text-muted-foreground">
              Unit
            </Label>
            <select
              id={`${label}-vu`}
              value={fields.unit || item.baseUnit}
              onChange={(e) => set("unit", e.target.value)}
              className="h-11 rounded-md border border-input bg-background px-3 text-sm"
            >
              {volumeUnits.map((u) => (
                <option key={u} value={u}>
                  {UNIT_CATALOG[u].label}
                </option>
              ))}
            </select>
          </div>
        </div>
      )
      break
    }
    default:
      body = numberField("qty", `Quantity (${baseLabel})`, { autoFocus: true })
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4 rounded-md bg-muted/50 p-3">
      {body}
      <p className="text-sm" aria-live="polite">
        {preview.error ? (
          <span className="text-destructive">{preview.error}</span>
        ) : preview.total !== null ? (
          <span className="text-muted-foreground">
            Total <span className="font-medium tabular-nums text-foreground">{formatBase(preview.total, item)}</span>
          </span>
        ) : (
          <span className="text-muted-foreground">Enter what you see, or mark it zero.</span>
        )}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={saving || !preview.entry || !!preview.error}>
          {saving ? "Saving…" : "Save"}
        </Button>
        <Button type="button" variant="outline" disabled={saving} onClick={() => onSave({ kind: "zero" })}>
          Mark zero
        </Button>
        {initial ? (
          <Button type="button" variant="ghost" disabled={saving} onClick={() => onSave(null)}>
            Clear
          </Button>
        ) : null}
        <Button type="button" variant="ghost" className="ml-auto" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  )
}
