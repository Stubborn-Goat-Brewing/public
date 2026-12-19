export const BAR_CATEGORIES = [
  "Beer",
  "Wine",
  "Liquor",
  "RTD Cocktail",
  "NA Beverage",
  "Mixer",
  "Other",
] as const
export type BarCategory = (typeof BAR_CATEGORIES)[number]

/** Matches the Container Size dropdown on the spreadsheet's Bar Products tab. */
export const CONTAINER_SIZES = [
  "12 OZ",
  "16 OZ",
  "750 ML",
  "700 ML",
  "1.75 L",
  "1 L",
  "2.5 Gal BiB",
  "5 Gal BiB",
] as const
export type ContainerSize = (typeof CONTAINER_SIZES)[number]

/** Standard container sizes followed by any custom sizes already in use. */
export function sizeOptionsFrom(existing: string[]) {
  const known = new Set<string>(CONTAINER_SIZES)
  const added = [...new Set(existing.filter((s) => s && !known.has(s)))].sort()
  return [...CONTAINER_SIZES, ...added]
}

export const PRODUCT_STATUSES = ["carry", "discontinue"] as const
export type ProductStatus = (typeof PRODUCT_STATUSES)[number]

/** How a product may be ordered from its vendor. */
export const ORDER_UNIT_RULES = ["case", "each", "either"] as const
export type OrderUnitRule = (typeof ORDER_UNIT_RULES)[number]
export type OrderUnit = "case" | "each"

export const ORDER_UNIT_RULE_LABEL: Record<OrderUnitRule, string> = {
  case: "Case only",
  each: "Each only",
  either: "Case or each",
}

/** A case of one is the same as one each, so treat it as each. */
export function allowedOrderUnits(rule: OrderUnitRule, unitsPerCase: number): OrderUnit[] {
  if (unitsPerCase <= 1) return ["each"]
  return rule === "either" ? ["case", "each"] : [rule]
}

/** Converts a quantity stored in individual units into the unit it is entered in. */
export function toOrderUnit(each: number, unit: OrderUnit, unitsPerCase: number): number {
  return unit === "case" && unitsPerCase > 1 ? each / unitsPerCase : each
}

export function formatOrderQty(each: number, unit: OrderUnit | null, unitsPerCase: number): string {
  if (unit === "each" || unitsPerCase <= 1) return `${each} ea`
  return formatCases(each, unitsPerCase)
}

export type CountStatus = "draft" | "submitted"
export type OrderStatus = "open" | "ordered" | "closed" | "canceled"

/** Both locations are in Pennsylvania; render every timestamp in Eastern time. */
export const INVENTORY_TZ = "America/New_York"

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  open: "Ordering",
  ordered: "Awaiting receipt",
  closed: "Closed",
  canceled: "Canceled",
}

/** Per-supplier (v2) purchase orders use the Draft / Placed / Received wording. */
export const PO_STATUS_LABEL: Record<OrderStatus, string> = {
  open: "Draft",
  ordered: "Placed",
  closed: "Received",
  canceled: "Canceled",
}

export function formatNumber(n: number | null | undefined, digits = 2): string {
  if (n == null || !Number.isFinite(n)) return "—"
  return Number(n.toFixed(digits)).toLocaleString("en-US")
}

const moneyFmt = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" })
export function formatMoney(n: number | null | undefined): string {
  return n == null || !Number.isFinite(n) ? "—" : moneyFmt.format(n)
}

export const COUNT_STATUS_LABEL: Record<CountStatus, string> = {
  draft: "In progress",
  submitted: "Submitted",
}

const dateFmt = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
})

const dateTimeFmt = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: INVENTORY_TZ,
})

/** Formats a Postgres `date` (YYYY-MM-DD) without shifting it across time zones. */
export function formatCountDate(date: string | null | undefined): string {
  if (!date) return "—"
  return dateFmt.format(new Date(`${date}T12:00:00Z`))
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—"
  return dateTimeFmt.format(new Date(iso))
}

/** "2 cs + 3" style helper so counts in bottles/cans are easy to read as cases. */
export function formatCases(each: number, unitsPerCase: number): string {
  if (unitsPerCase <= 1) return `${each} ea`
  const cases = Math.floor(each / unitsPerCase)
  const rest = each % unitsPerCase
  if (cases === 0) return `${rest} ea`
  return rest === 0 ? `${cases} cs` : `${cases} cs + ${rest}`
}

/** Units still needed to get back to par, matching the old spreadsheet formula. */
export function reorderNeed(line: {
  product_status: string
  par_level: number
  on_hand: number | null
  on_order: number
}): number {
  if (line.product_status !== "carry" || line.on_hand === null) return 0
  return Math.max(line.par_level - (line.on_hand + line.on_order), 0)
}

const zonedDateFmt = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: INVENTORY_TZ,
})

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—"
  return zonedDateFmt.format(new Date(iso))
}

/**
 * Converts a `date` input value (YYYY-MM-DD) to ISO, or null when blank.
 * 17:00 UTC is midday Eastern in both EST and EDT, so the stored date never shifts.
 */
export function dateInputToIso(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const date = new Date(`${value}T17:00:00Z`)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

/** Today's date in the inventory timezone, as a `date` input value (YYYY-MM-DD). */
export function todayDateInput(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: INVENTORY_TZ }).format(new Date())
}

/** A stored ISO timestamp as a `date` input value (YYYY-MM-DD) in the inventory timezone. */
export function isoToDateInput(iso: string | null | undefined): string {
  if (!iso) return ""
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ""
  return new Intl.DateTimeFormat("en-CA", { timeZone: INVENTORY_TZ }).format(date)
}

export const NOT_RECEIVED_REASONS = [
  { value: "partial", label: "Partial order received" },
  { value: "cancelled", label: "Cancelled" },
  { value: "backordered", label: "Backordered" },
  { value: "discontinued", label: "No longer available" },
  { value: "out_of_stock", label: "Temporarily out of stock" },
  { value: "other", label: "Other" },
] as const

export type NotReceivedReason = (typeof NOT_RECEIVED_REASONS)[number]["value"]

export const NOT_RECEIVED_NOTE_MAX = 50

export function notReceivedLabel(reason: string | null, note: string | null): string {
  if (!reason) return ""
  if (reason === "other") return note || "Other"
  return NOT_RECEIVED_REASONS.find((r) => r.value === reason)?.label ?? reason
}

/** Converts a `datetime-local` value (browser local time) to ISO, or null when blank. */
export function localInputToIso(value: string): string | null {
  if (!value || !value.includes("T")) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

export function groupBy<T, K extends string>(items: T[], key: (item: T) => K): [K, T[]][] {
  const map = new Map<K, T[]>()
  for (const item of items) {
    const k = key(item)
    const bucket = map.get(k)
    if (bucket) bucket.push(item)
    else map.set(k, [item])
  }
  return [...map.entries()]
}
