import { UNIT_CATALOG, type BaseUnit } from "./units"

export const INVOICE_STATUSES = ["uploading", "extracting", "needs_review", "disputed", "approved", "failed"] as const
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number]

export const INVOICE_STATUS_LABEL: Record<InvoiceStatus, string> = {
  uploading: "Uploading",
  extracting: "Reading",
  needs_review: "Needs review",
  disputed: "Disputed",
  approved: "Approved",
  failed: "Couldn't read",
}

export const PAYMENT_STATUSES = ["unpaid", "scheduled", "partially_paid", "paid", "void"] as const
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number]

export const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = {
  unpaid: "Unpaid",
  scheduled: "Scheduled",
  partially_paid: "Partly paid",
  paid: "Paid",
  void: "Void",
}

export const PAYMENT_METHODS = ["check", "ach", "card", "cash", "credit", "other"] as const
export type PaymentMethod = (typeof PAYMENT_METHODS)[number]

export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  check: "Check",
  ach: "ACH",
  card: "Card",
  cash: "Cash",
  credit: "Vendor credit",
  other: "Other",
}

export const FLAG_KIND_LABEL: Record<string, string> = {
  possible_duplicate: "Possible duplicate",
  no_po: "No purchase order",
  unmatched_line: "Unmatched line",
  substitute: "Substitute item",
  price_variance: "Price variance",
  over_billed: "Billed more than received",
  damaged_billed: "Damaged goods billed",
  not_invoiced: "Received, not invoiced",
  header_mismatch: "Totals don't add up",
}

export const INVOICE_LINE_TYPES = ["product", "deposit", "credit", "fee", "tax", "other"] as const
export type InvoiceLineType = (typeof INVOICE_LINE_TYPES)[number]

export const INVOICE_LINE_TYPE_LABEL: Record<InvoiceLineType, string> = {
  product: "Product",
  deposit: "Deposit",
  credit: "Credit / return",
  fee: "Fee / delivery",
  tax: "Tax",
  other: "Other",
}

export const INVOICE_MAX_BYTES = 20 * 1024 * 1024

export const RECEIPT_MAX_BYTES = 20 * 1024 * 1024
export const RECEIPT_ACCEPT = ".pdf,.jpg,.jpeg,.png,.webp,.heic,.heif,application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif"

const RECEIPT_CONTENT_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
}

/** Normalized storage extension for an accepted receipt file name, or null if the type isn't allowed. */
export function receiptExtension(fileName: string): string | null {
  const ext = fileName.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1]
  if (!ext) return null
  const normalized = ext === "jpeg" ? "jpg" : ext
  return normalized in RECEIPT_CONTENT_TYPES ? normalized : null
}

export function receiptContentType(fileName: string): string | null {
  const ext = receiptExtension(fileName)
  return ext ? RECEIPT_CONTENT_TYPES[ext] : null
}

export interface InvoiceLine {
  id: string
  line_no: number
  line_type: InvoiceLineType
  vendor_item_code: string | null
  description: string
  quantity: number | null
  unit: "case" | "each" | "unit" | null
  unit_name: string | null
  list_unit_price: number | null
  unit_discount: number | null
  unit_price: number | null
  extended_price: number | null
  product_id: string | null
  purchase_order_line_id: string | null
  match_source: "code" | "ai" | "manual" | null
}

export function formatMoney(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—"
  return value.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: digits,
  })
}

/** Units an invoice line can be priced in. "lb" is stored as a custom unit (unit 'unit', unit_name 'lb'). */
export type InvoiceUnit = "case" | "each" | "lb"

/** How many invoiced "eaches" one line unit holds, or null when it can't be converted. */
export function eachesPerUnit(unit: InvoiceUnit | null, unitsPerCase: number, eachesPerLb: number | null = null): number | null {
  if (unit === "case") return Math.max(unitsPerCase, 1)
  if (unit === "each") return 1
  if (unit === "lb") return eachesPerLb && eachesPerLb > 0 ? eachesPerLb : null
  return null
}

/** Cost of a single unit (bottle/can/chub) from a case, each, or per-pound price. */
export function costPerEach(
  unit: InvoiceUnit | null,
  unitPrice: number | null,
  unitsPerCase: number,
  eachesPerLb: number | null = null,
): number | null {
  if (unitPrice === null) return null
  const k = eachesPerUnit(unit, unitsPerCase, eachesPerLb)
  return k ? unitPrice / k : null
}

/** Base units in one pound, or null when the item isn't measured by weight. */
export function poundInBase(baseUnit: string | null | undefined): number | null {
  const def = baseUnit ? UNIT_CATALOG[baseUnit as BaseUnit] : undefined
  if (!def || def.dimension !== "weight") return null
  return UNIT_CATALOG.lb.toCanonical / def.toCanonical
}

/** Base units one invoiced "each" holds. Mirrors public._legacy_each_factor. */
export function basePerEach(
  baseUnit: string,
  unitsPerCase: number | null,
  packs: { factor: number; is_purchase_unit: boolean; is_count_unit: boolean }[],
): number {
  if (baseUnit === "each") return 1
  const buyPack = packs.filter((u) => u.is_purchase_unit).sort((a, b) => b.factor - a.factor)[0]
  if (buyPack && unitsPerCase) return buyPack.factor / unitsPerCase
  const smallest = packs.filter((u) => u.is_count_unit).sort((a, b) => a.factor - b.factor)[0]
  return smallest ? smallest.factor : 1
}

/**
 * Share of an invoice-level discount that lands on one unit of a line, split by
 * each line's share of the product total. Mirrors approve_invoice in Postgres.
 */
export function allocatedUnitDiscount(
  invoiceDiscount: number,
  lineTotal: number | null,
  quantity: number | null,
  productBase: number,
): number {
  if (invoiceDiscount <= 0 || productBase <= 0 || !quantity || quantity <= 0) return 0
  const amount = Math.max(lineTotal ?? 0, 0)
  return Math.round(((invoiceDiscount * amount) / productBase / quantity) * 10000) / 10000
}

/**
 * Duplicate-check key for an invoice number. Mirrors the generated column
 * invoices.invoice_number_norm: lowercase, keep only a-z0-9, then drop zeros
 * between a leading letter prefix and the first digit ("INV-0042" -> "inv42").
 */
export function normalizeInvoiceNumber(invoiceNumber: string | null | undefined): string | null {
  const compact = (invoiceNumber ?? "").toLowerCase().replace(/[^a-z0-9]/g, "")
  return compact.replace(/^([a-z]*)0+([0-9])/, "$1$2") || null
}

export const HEADER_TOLERANCE = 0.05

export interface HeaderReconcileInput {
  lines: { line_type: InvoiceLineType; amount: number | null }[]
  tax?: number | null
  deposits?: number | null
  freight?: number | null
  credits?: number | null
  discounts?: number | null
  total?: number | null
}

export interface HeaderReconcile {
  productLines: number
  tax: number
  deposits: number
  freight: number
  credits: number
  discounts: number
  expected: number
  /** Invoice total minus expected; null when there's no total to compare against. */
  diff: number | null
  /** Same condition as the header_mismatch flag in _invoice_flag_candidates. */
  mismatch: boolean
  taxFromLines: boolean
  depositsFromLines: boolean
  creditsFromLines: boolean
}

/**
 * Lines + tax + deposits + freight − credits − discounts, compared to the
 * invoice total. Tax, deposit and credit lines replace the matching header
 * field rather than adding to it; credits always reduce the total regardless
 * of sign. Mirrors the header_mismatch flag in Postgres.
 */
export function reconcileHeader(input: HeaderReconcileInput): HeaderReconcile {
  const sumOf = (types: InvoiceLineType[]) =>
    input.lines.filter((l) => types.includes(l.line_type)).reduce((s, l) => s + (l.amount ?? 0), 0)
  const has = (type: InvoiceLineType) => input.lines.some((l) => l.line_type === type)

  const taxFromLines = has("tax")
  const depositsFromLines = has("deposit")
  const creditsFromLines = has("credit")

  const productLines = sumOf(["product", "fee", "other"])
  const tax = taxFromLines ? sumOf(["tax"]) : (input.tax ?? 0)
  const deposits = depositsFromLines ? sumOf(["deposit"]) : (input.deposits ?? 0)
  const freight = input.freight ?? 0
  const credits = creditsFromLines ? Math.abs(sumOf(["credit"])) : (input.credits ?? 0)
  const discounts = input.discounts ?? 0

  const expected = Math.round((productLines + tax + deposits + freight - credits - discounts) * 100) / 100
  const total = input.total
  const diff = total === null || total === undefined || Number.isNaN(total) ? null : Math.round((total - expected) * 100) / 100
  const mismatch = diff !== null && input.lines.length > 0 && Math.abs(diff) > HEADER_TOLERANCE

  return { productLines, tax, deposits, freight, credits, discounts, expected, diff, mismatch, taxFromLines, depositsFromLines, creditsFromLines }
}

/** Percent change from previous to current, or null when either side is missing. */
export function pctChange(previous: number | null | undefined, current: number | null | undefined): number | null {
  if (previous === null || previous === undefined || current === null || current === undefined || previous === 0) {
    return null
  }
  return ((current - previous) / previous) * 100
}

/** Postgres numeric columns arrive as strings through PostgREST. */
export function num(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null
  const n = typeof value === "number" ? value : Number(value)
  return Number.isFinite(n) ? n : null
}
