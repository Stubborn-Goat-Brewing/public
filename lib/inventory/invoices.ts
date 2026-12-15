export const INVOICE_STATUSES = ["uploading", "extracting", "needs_review", "approved", "failed"] as const
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number]

export const INVOICE_STATUS_LABEL: Record<InvoiceStatus, string> = {
  uploading: "Uploading",
  extracting: "Reading",
  needs_review: "Needs review",
  approved: "Approved",
  failed: "Couldn't read",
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

export interface InvoiceLine {
  id: string
  line_no: number
  line_type: InvoiceLineType
  vendor_item_code: string | null
  description: string
  quantity: number | null
  unit: "case" | "each" | null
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

/** Cost of a single unit (bottle/can/keg) from a case or each price. */
export function costPerEach(unit: "case" | "each" | null, unitPrice: number | null, unitsPerCase: number): number | null {
  if (unitPrice === null || unit === null) return null
  return unit === "case" ? unitPrice / Math.max(unitsPerCase, 1) : unitPrice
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
