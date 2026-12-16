export type SuggestionInput = {
  /** Purchasing target in base units. */
  target: number
  /** Usable on-hand in base units; damaged/expired/quarantined stock excluded. */
  usableOnHand: number
  /** Ordered but not yet received, in base units. */
  outstanding: number
  /** Base units per purchase unit (e.g. 24 for a case of cans). */
  packFactor: number
  /** Minimum order in purchase units. */
  minOrderQty?: number | null
}

export type Suggestion = {
  needBase: number
  purchaseUnits: number
  orderBase: number
  belowMinimum: boolean
}

/**
 * Mirrors the SQL `order_suggestions` function:
 * need = max(0, target − usable − outstanding), rounded up to whole packs,
 * then raised to the supplier minimum.
 */
export function suggestOrder(input: SuggestionInput): Suggestion {
  const factor = input.packFactor > 0 ? input.packFactor : 1
  const need = Math.max(0, input.target - input.usableOnHand - input.outstanding)
  if (need === 0) return { needBase: 0, purchaseUnits: 0, orderBase: 0, belowMinimum: false }
  let units = Math.ceil(need / factor - 1e-9)
  const min = input.minOrderQty ?? 0
  const belowMinimum = min > 0 && units < min
  if (belowMinimum) units = Math.ceil(min)
  return { needBase: need, purchaseUnits: units, orderBase: units * factor, belowMinimum }
}
