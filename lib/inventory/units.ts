export type BaseUnit = "each" | "mL" | "L" | "fl_oz" | "gal" | "g" | "kg" | "oz_wt" | "lb"
export type Dimension = "count" | "volume" | "weight"

export type CountMethod = "units" | "packs" | "partial" | "weight" | "volume" | "keg"

type UnitDef = { label: string; dimension: Dimension; toCanonical: number }

/** Canonical units: count → each, volume → mL, weight → g. */
export const UNIT_CATALOG: Record<BaseUnit, UnitDef> = {
  each: { label: "each", dimension: "count", toCanonical: 1 },
  mL: { label: "mL", dimension: "volume", toCanonical: 1 },
  L: { label: "L", dimension: "volume", toCanonical: 1000 },
  fl_oz: { label: "fl oz", dimension: "volume", toCanonical: 29.5735295625 },
  gal: { label: "gal", dimension: "volume", toCanonical: 3785.411784 },
  g: { label: "g", dimension: "weight", toCanonical: 1 },
  kg: { label: "kg", dimension: "weight", toCanonical: 1000 },
  oz_wt: { label: "oz", dimension: "weight", toCanonical: 28.349523125 },
  lb: { label: "lb", dimension: "weight", toCanonical: 453.59237 },
}

export const BASE_UNITS = Object.keys(UNIT_CATALOG) as BaseUnit[]

export class UnitConversionError extends Error {}

export function isBaseUnit(value: string): value is BaseUnit {
  return value in UNIT_CATALOG
}

export function dimensionOf(unit: BaseUnit): Dimension {
  return UNIT_CATALOG[unit].dimension
}

/**
 * Converts between units of the same dimension. Weight and volume are never
 * converted implicitly; pass an item-specific `gramsPerMl` density to allow it.
 */
export function convert(qty: number, from: BaseUnit, to: BaseUnit, opts: { gramsPerMl?: number } = {}): number {
  if (!Number.isFinite(qty)) throw new UnitConversionError("Quantity must be a number")
  const a = UNIT_CATALOG[from]
  const b = UNIT_CATALOG[to]
  if (a.dimension === b.dimension) return round((qty * a.toCanonical) / b.toCanonical)
  const density = opts.gramsPerMl
  if (density && density > 0) {
    if (a.dimension === "weight" && b.dimension === "volume") return round((qty * a.toCanonical) / density / b.toCanonical)
    if (a.dimension === "volume" && b.dimension === "weight") return round((qty * a.toCanonical * density) / b.toCanonical)
  }
  throw new UnitConversionError(`Can't convert ${a.label} to ${b.label} for this item`)
}

/** A named pack or container expressed in the item's base unit. */
export type ItemUnit = {
  id?: string
  name: string
  factor: number
  tareWeight?: number | null
  fullWeight?: number | null
  weightUnit?: BaseUnit | null
}

/** A count entry as the counter enters it. All parts are optional and additive. */
export type CountEntry =
  | { kind: "zero" }
  | { kind: "units"; qty: number }
  | { kind: "packs"; packs: { unitName: string; qty: number }[]; loose?: number }
  | { kind: "partial"; unitName: string; sealed: number; partial?: number }
  | { kind: "weight"; unitName?: string; sealed?: number; grossWeight?: number; weightUnit: BaseUnit }
  | { kind: "volume"; qty: number; unit: BaseUnit }

export type ItemContext = { baseUnit: BaseUnit; units: ItemUnit[]; gramsPerMl?: number; countUnitName?: string | null }

/**
 * The container staff think in for volume items (bottles of liquor or wine),
 * so totals read "3.5 bottle" rather than mL. Prefers the item's count unit,
 * otherwise its smallest container.
 */
export function displayUnitOf(item: ItemContext): ItemUnit | null {
  if (dimensionOf(item.baseUnit) !== "volume") return null
  const containers = item.units.filter((u) => u.factor > 1)
  const preferred = item.countUnitName ? containers.find((u) => u.name === item.countUnitName) : undefined
  return preferred ?? [...containers].sort((a, b) => a.factor - b.factor)[0] ?? null
}

function requireNonNegative(n: number | undefined, field: string) {
  if (n === undefined) return 0
  if (!Number.isFinite(n) || n < 0) throw new UnitConversionError(`${field} must be zero or more`)
  return n
}

function findUnit(item: ItemContext, name: string): ItemUnit {
  const unit = item.units.find((u) => u.name === name)
  if (!unit) throw new UnitConversionError(`Unknown unit "${name}"`)
  return unit
}

/** Resolves a count entry to a single quantity in the item's base unit. */
export function entryToBase(entry: CountEntry, item: ItemContext): number {
  switch (entry.kind) {
    case "zero":
      return 0
    case "units":
      return round(requireNonNegative(entry.qty, "Quantity"))
    case "packs": {
      let total = requireNonNegative(entry.loose, "Loose quantity")
      for (const p of entry.packs) total += requireNonNegative(p.qty, p.unitName) * findUnit(item, p.unitName).factor
      return round(total)
    }
    case "partial": {
      const unit = findUnit(item, entry.unitName)
      const sealed = requireNonNegative(entry.sealed, "Sealed")
      const partial = requireNonNegative(entry.partial, "Partial")
      if (partial > 1) throw new UnitConversionError("Partial must be between 0 and 1")
      return round((sealed + partial) * unit.factor)
    }
    case "weight": {
      const sealed = requireNonNegative(entry.sealed, "Sealed")
      const gross = requireNonNegative(entry.grossWeight, "Weight")
      const container = entry.unitName ? findUnit(item, entry.unitName) : undefined
      let total = container ? sealed * container.factor : 0
      if (gross > 0) {
        if (container && container.tareWeight != null && container.fullWeight != null && container.weightUnit) {
          const g = convert(gross, entry.weightUnit, container.weightUnit)
          const span = container.fullWeight - container.tareWeight
          if (span <= 0) throw new UnitConversionError("Container full weight must exceed its empty weight")
          const fraction = Math.min(1, Math.max(0, (g - container.tareWeight) / span))
          total += fraction * container.factor
        } else {
          total += convert(gross, entry.weightUnit, item.baseUnit, { gramsPerMl: item.gramsPerMl })
        }
      }
      return round(total)
    }
    case "volume":
      return convert(requireNonNegative(entry.qty, "Volume"), entry.unit, item.baseUnit, { gramsPerMl: item.gramsPerMl })
  }
}

/** Formats a base quantity using the largest whole packs, e.g. "2 case + 6 each". */
export function formatBase(qtyBase: number, item: ItemContext): string {
  const display = displayUnitOf(item)
  if (display) {
    const tenths = Math.round((Math.abs(qtyBase) / display.factor) * 10) / 10
    return (qtyBase < 0 && tenths > 0 ? "−" : "") + `${formatNumber(tenths)} ${display.name}`
  }
  const baseLabel = UNIT_CATALOG[item.baseUnit].label
  if (qtyBase === 0) return `0 ${baseLabel}`
  const packs = [...item.units].filter((u) => u.factor > 1).sort((a, b) => b.factor - a.factor)
  let rest = Math.abs(qtyBase)
  const parts: string[] = []
  for (const u of packs) {
    const n = Math.floor(rest / u.factor + 1e-9)
    if (n > 0) {
      parts.push(`${n} ${u.name}`)
      rest = round(rest - n * u.factor)
    }
  }
  if (rest > 0 || parts.length === 0) parts.push(`${formatNumber(rest)} ${baseLabel}`)
  return (qtyBase < 0 ? "−" : "") + parts.join(" + ")
}

function pluralUnit(name: string, qty: number): string {
  if (qty === 1 || ["each", "mL", "L", "fl oz", "gal", "g", "kg", "oz", "lb"].includes(name)) return name
  return /(s|x|ch|sh)$/i.test(name) ? `${name}es` : `${name}s`
}

/**
 * Writes a base-unit amount the way staff count it: "12 bottles (1 case)",
 * "13 bottles (1 case + 1 bottle)", "24 each (1 case)". Falls back to the base unit.
 */
export function formatCount(qtyBase: number, item: ItemContext): string {
  const caseUnit = item.units
    .filter((u) => u.name.toLowerCase() === "case" && u.factor > 1)
    .sort((a, b) => a.factor - b.factor)[0]
  const single =
    displayUnitOf(item) ??
    item.units
      .filter((u) => u.factor >= 1 && u.name.toLowerCase() !== "case" && (!caseUnit || u.factor < caseUnit.factor))
      .sort((a, b) => a.factor - b.factor)[0] ??
    null
  const itemName = single?.name ?? UNIT_CATALOG[item.baseUnit].label
  const itemFactor = single?.factor ?? 1
  const sign = qtyBase < 0 ? "−" : ""
  const abs = Math.abs(qtyBase)
  const items = Math.round((abs / itemFactor) * 100) / 100
  let text = `${sign}${formatNumber(items)} ${pluralUnit(itemName, items)}`
  if (caseUnit && caseUnit.factor > itemFactor) {
    const cases = Math.floor(abs / caseUnit.factor + 1e-6)
    if (cases >= 1) {
      const rest = Math.round(((abs - cases * caseUnit.factor) / itemFactor) * 100) / 100
      text += ` (${cases} ${pluralUnit(caseUnit.name, cases)}${rest > 0 ? ` + ${formatNumber(rest)} ${pluralUnit(itemName, rest)}` : ""})`
    }
  }
  return text
}

export function formatNumber(n: number): string {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(n)
}

/** Rounds to 4 decimal places to match numeric(14,4) storage. */
export function round(n: number): number {
  return Math.round(n * 10_000) / 10_000
}
