export const ORDER_IMPORT_STATUSES = ["uploading", "extracting", "needs_review", "failed", "imported"] as const
export type OrderImportStatus = (typeof ORDER_IMPORT_STATUSES)[number]

export const ORDER_IMPORT_STATUS_LABEL: Record<OrderImportStatus, string> = {
  uploading: "Uploading",
  extracting: "Reading",
  needs_review: "Needs review",
  failed: "Couldn't read",
  imported: "Imported",
}

export interface ProductUnit {
  id: string
  name: string
  factor: number
  is_purchase_unit: boolean
}

export interface UnitProduct {
  base_unit: string
  units_per_case: number
  units: ProductUnit[]
}

export interface UnitChoice {
  id: string | null
  label: string
}

function formatFactor(n: number) {
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(3)))
}

/** The units a line can be ordered in: the product's base unit plus its saved units. */
export function unitChoices(product: UnitProduct): UnitChoice[] {
  const saved = [...product.units]
    .filter((u) => u.factor > 0)
    .sort((a, b) => a.factor - b.factor)
    .map((u) => ({ id: u.id, label: `${u.name} (${formatFactor(u.factor)} ${product.base_unit})` }))
  return [{ id: null, label: product.base_unit }, ...saved]
}

/**
 * Picks the product unit that matches what the vendor's document says ("case"
 * or "each"). When the document is in cases but the product has no saved case
 * unit and counts in eaches, the quantity is converted to eaches instead.
 */
export function defaultOrderUnit(
  product: UnitProduct,
  label: "case" | "each" | null,
  quantity: number | null,
): { unitId: string | null; quantity: number | null } {
  const caseUnit = product.units.find((u) => /^cases?$/i.test(u.name.trim()))
  const singles = product.units.filter((u) => u !== caseUnit && u.factor > 0).sort((a, b) => a.factor - b.factor)
  const eachBase = product.base_unit.trim().toLowerCase() === "each"

  if (label === "case") {
    if (caseUnit) return { unitId: caseUnit.id, quantity }
    if (eachBase && product.units_per_case > 1 && quantity != null) {
      return { unitId: null, quantity: quantity * product.units_per_case }
    }
    return { unitId: null, quantity }
  }
  if (label === "each") {
    if (eachBase) return { unitId: null, quantity }
    return { unitId: singles[0]?.id ?? null, quantity }
  }
  const purchase = product.units.find((u) => u.is_purchase_unit)
  return { unitId: purchase?.id ?? caseUnit?.id ?? null, quantity }
}
