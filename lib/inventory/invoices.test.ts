import { describe, expect, it } from "vitest"
import {
  allocatedUnitDiscount,
  basePerEach,
  costPerEach,
  eachesPerUnit,
  normalizeInvoiceNumber,
  poundInBase,
  reconcileHeader,
} from "./invoices"

describe("pound-priced lines", () => {
  const beefPacks = [
    { factor: 640, is_purchase_unit: true, is_count_unit: true },
    { factor: 160, is_purchase_unit: false, is_count_unit: true },
  ]
  it("knows how many base units a pound is for weight items only", () => {
    expect(poundInBase("oz_wt")).toBeCloseTo(16, 6)
    expect(poundInBase("lb")).toBe(1)
    expect(poundInBase("g")).toBeCloseTo(453.59237, 4)
    expect(poundInBase("fl_oz")).toBeNull()
    expect(poundInBase("each")).toBeNull()
  })
  it("prices a catch-weight chub from a per-pound invoice price", () => {
    const each = basePerEach("oz_wt", 4, beefPacks)
    expect(each).toBe(160)
    const eachPerLb = (poundInBase("oz_wt") as number) / each
    expect(eachesPerUnit("lb", 4, eachPerLb)).toBeCloseTo(0.1, 6)
    expect(costPerEach("lb", 4.059, 4, eachPerLb)).toBeCloseTo(40.59, 4)
  })
  it("can't price per pound without a weight conversion", () => {
    expect(costPerEach("lb", 4.059, 4, null)).toBeNull()
  })
  it("keeps case and each pricing unchanged", () => {
    expect(costPerEach("case", 48, 4)).toBe(12)
    expect(costPerEach("each", 12, 4)).toBe(12)
  })
})

describe("normalizeInvoiceNumber", () => {
  it("treats INV-0042 and inv 42 as the same number", () => {
    expect(normalizeInvoiceNumber("INV-0042")).toBe("inv42")
    expect(normalizeInvoiceNumber("inv 42")).toBe("inv42")
  })
  it("ignores case, spaces, dashes, slashes and dots", () => {
    expect(normalizeInvoiceNumber(" Inv/00.42 ")).toBe("inv42")
  })
  it("drops leading zeros on a bare number", () => {
    expect(normalizeInvoiceNumber("000123")).toBe("123")
  })
  it("keeps a single zero", () => {
    expect(normalizeInvoiceNumber("0000")).toBe("0")
  })
  it("keeps zeros inside the number", () => {
    expect(normalizeInvoiceNumber("INV-1005")).toBe("inv1005")
    expect(normalizeInvoiceNumber("A-0042-007")).toBe("a42007")
  })
  it("keeps different prefixes distinct", () => {
    expect(normalizeInvoiceNumber("INV-42")).not.toBe(normalizeInvoiceNumber("CR-42"))
  })
  it("returns null for empty or punctuation-only numbers", () => {
    expect(normalizeInvoiceNumber(null)).toBeNull()
    expect(normalizeInvoiceNumber("")).toBeNull()
    expect(normalizeInvoiceNumber(" - / ")).toBeNull()
  })
})

describe("reconcileHeader", () => {
  const products = [
    { line_type: "product" as const, amount: 240 },
    { line_type: "product" as const, amount: 60.5 },
  ]

  it("balances lines + tax + deposits + freight − credits − discounts", () => {
    const r = reconcileHeader({ lines: products, tax: 18.03, deposits: 12, freight: 25, credits: 10, discounts: 5, total: 340.53 })
    expect(r.expected).toBe(340.53)
    expect(r.diff).toBe(0)
    expect(r.mismatch).toBe(false)
  })

  it("flags a total that's off by more than 5 cents", () => {
    const r = reconcileHeader({ lines: products, total: 310 })
    expect(r.expected).toBe(300.5)
    expect(r.diff).toBe(9.5)
    expect(r.mismatch).toBe(true)
  })

  it("allows rounding differences up to 5 cents", () => {
    expect(reconcileHeader({ lines: products, total: 300.55 }).mismatch).toBe(false)
    expect(reconcileHeader({ lines: products, total: 300.56 }).mismatch).toBe(true)
  })

  it("counts fee and other lines with products", () => {
    const r = reconcileHeader({
      lines: [...products, { line_type: "fee", amount: 15 }, { line_type: "other", amount: 4.5 }],
      total: 320,
    })
    expect(r.productLines).toBe(320)
    expect(r.mismatch).toBe(false)
  })

  it("uses tax lines instead of the header tax, never both", () => {
    const r = reconcileHeader({ lines: [...products, { line_type: "tax", amount: 18 }], tax: 18, total: 318.5 })
    expect(r.taxFromLines).toBe(true)
    expect(r.tax).toBe(18)
    expect(r.mismatch).toBe(false)
  })

  it("uses deposit lines instead of the header deposits", () => {
    const r = reconcileHeader({ lines: [...products, { line_type: "deposit", amount: 30 }], deposits: 99, total: 330.5 })
    expect(r.deposits).toBe(30)
    expect(r.mismatch).toBe(false)
  })

  it("subtracts credit lines whether they're entered as positive or negative", () => {
    const negative = reconcileHeader({ lines: [...products, { line_type: "credit", amount: -20 }], total: 280.5 })
    const positive = reconcileHeader({ lines: [...products, { line_type: "credit", amount: 20 }], total: 280.5 })
    expect(negative.credits).toBe(20)
    expect(positive.credits).toBe(20)
    expect(negative.mismatch).toBe(false)
    expect(positive.mismatch).toBe(false)
  })

  it("uses credit lines instead of the header credits", () => {
    const r = reconcileHeader({ lines: [...products, { line_type: "credit", amount: -20 }], credits: 50, total: 280.5 })
    expect(r.creditsFromLines).toBe(true)
    expect(r.credits).toBe(20)
  })

  it("adds freight from the header", () => {
    const r = reconcileHeader({ lines: products, freight: 35, total: 300.5 })
    expect(r.expected).toBe(335.5)
    expect(r.mismatch).toBe(true)
  })

  it("treats missing line amounts and header fields as zero", () => {
    const r = reconcileHeader({ lines: [{ line_type: "product", amount: null }, { line_type: "product", amount: 10 }], total: 10 })
    expect(r.expected).toBe(10)
    expect(r.mismatch).toBe(false)
  })

  it("avoids floating-point noise", () => {
    const r = reconcileHeader({
      lines: [{ line_type: "product", amount: 0.1 }, { line_type: "product", amount: 0.2 }],
      total: 0.3,
    })
    expect(r.expected).toBe(0.3)
    expect(r.diff).toBe(0)
  })

  it("doesn't flag when there's no total or no lines", () => {
    expect(reconcileHeader({ lines: products, total: null }).diff).toBeNull()
    expect(reconcileHeader({ lines: products, total: null }).mismatch).toBe(false)
    expect(reconcileHeader({ lines: [], total: 100 }).mismatch).toBe(false)
  })
})

describe("costPerEach", () => {
  it("splits a case price across its units", () => {
    expect(costPerEach("case", 36, 24)).toBe(1.5)
  })
  it("returns an each price unchanged", () => {
    expect(costPerEach("each", 2.25, 24)).toBe(2.25)
  })
  it("treats a zero or missing case size as one", () => {
    expect(costPerEach("case", 30, 0)).toBe(30)
  })
  it("returns null without a price or unit", () => {
    expect(costPerEach("case", null, 24)).toBeNull()
    expect(costPerEach(null, 10, 24)).toBeNull()
  })
})

describe("allocatedUnitDiscount", () => {
  it("splits an invoice discount by each line's share of the product total", () => {
    // $20 off a $400 product total; this line is $100 for 10 units -> $5 share -> $0.50/unit
    expect(allocatedUnitDiscount(20, 100, 10, 400)).toBe(0.5)
  })
  it("sums back to the full discount across lines", () => {
    const lines = [
      { total: 240, qty: 24 },
      { total: 60, qty: 6 },
      { total: 100, qty: 4 },
    ]
    const base = lines.reduce((s, l) => s + l.total, 0)
    const allocated = lines.reduce((s, l) => s + allocatedUnitDiscount(20, l.total, l.qty, base) * l.qty, 0)
    expect(allocated).toBeCloseTo(20, 2)
  })
  it("gives nothing when there's no discount, quantity, or base", () => {
    expect(allocatedUnitDiscount(0, 100, 10, 400)).toBe(0)
    expect(allocatedUnitDiscount(20, 100, 0, 400)).toBe(0)
    expect(allocatedUnitDiscount(20, 100, 10, 0)).toBe(0)
  })
  it("ignores negative line totals", () => {
    expect(allocatedUnitDiscount(20, -50, 1, 400)).toBe(0)
  })
})
