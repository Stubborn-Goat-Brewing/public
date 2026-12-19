import { describe, expect, it } from "vitest"
import { UnitConversionError, convert, entryToBase, formatBase, type ItemContext } from "./units"
import { suggestOrder } from "./suggestions"

const cans: ItemContext = { baseUnit: "each", units: [{ name: "case", factor: 24 }] }
const vodka: ItemContext = { baseUnit: "mL", units: [{ name: "bottle", factor: 750 }, { name: "case", factor: 9000 }] }
const napkins: ItemContext = { baseUnit: "each", units: [{ name: "pack", factor: 50 }] }
const keg: ItemContext = {
  baseUnit: "fl_oz",
  units: [{ name: "half barrel", factor: 1984, tareWeight: 30, fullWeight: 160, weightUnit: "lb" }],
}

describe("entryToBase", () => {
  it("adds cases and loose cans", () => {
    expect(entryToBase({ kind: "packs", packs: [{ unitName: "case", qty: 2 }], loose: 6 }, cans)).toBe(54)
  })
  it("adds sealed bottles and a partial", () => {
    expect(entryToBase({ kind: "partial", unitName: "bottle", sealed: 3, partial: 0.5 }, vodka)).toBe(2625)
  })
  it("adds packs of napkins and loose", () => {
    expect(entryToBase({ kind: "packs", packs: [{ unitName: "pack", qty: 2 }], loose: 20 }, napkins)).toBe(120)
  })
  it("treats explicit zero as zero", () => {
    expect(entryToBase({ kind: "zero" }, cans)).toBe(0)
  })
  it("reads a keg from its scale weight", () => {
    expect(entryToBase({ kind: "weight", unitName: "half barrel", sealed: 1, grossWeight: 95, weightUnit: "lb" }, keg)).toBe(2976)
  })
  it("rejects a partial above one container", () => {
    expect(() => entryToBase({ kind: "partial", unitName: "bottle", sealed: 0, partial: 1.5 }, vodka)).toThrow(UnitConversionError)
  })
  it("rejects negative quantities", () => {
    expect(() => entryToBase({ kind: "units", qty: -1 }, cans)).toThrow(UnitConversionError)
  })
})

describe("convert", () => {
  it("converts lb to weight oz", () => {
    expect(convert(2, "lb", "oz_wt")).toBe(32)
  })
  it("converts gallons to fluid oz", () => {
    expect(convert(1, "gal", "fl_oz")).toBe(128)
  })
  it("keeps weight oz and fluid oz distinct", () => {
    expect(() => convert(16, "oz_wt", "fl_oz")).toThrow(UnitConversionError)
  })
  it("rejects weight to volume without a density", () => {
    expect(() => convert(1, "kg", "L")).toThrow(UnitConversionError)
  })
  it("allows weight to volume with an item density", () => {
    expect(convert(1, "kg", "L", { gramsPerMl: 1 })).toBe(1)
  })
})

describe("formatBase", () => {
  it("splits into whole packs and remainder", () => {
    expect(formatBase(54, cans)).toBe("2 case + 6 each")
  })
  it("shows volume items in bottles to the tenth", () => {
    expect(formatBase(2625, vodka)).toBe("3.5 bottle")
    expect(formatBase(9300, vodka)).toBe("12.4 bottle")
    expect(formatBase(0, vodka)).toBe("0 bottle")
    expect(formatBase(-375, vodka)).toBe("−0.5 bottle")
  })
})

describe("suggestOrder", () => {
  it("rounds up to whole packs", () => {
    expect(suggestOrder({ target: 96, usableOnHand: 54, outstanding: 0, packFactor: 24 })).toMatchObject({ purchaseUnits: 2, orderBase: 48 })
  })
  it("subtracts outstanding orders", () => {
    expect(suggestOrder({ target: 96, usableOnHand: 54, outstanding: 48, packFactor: 24 }).purchaseUnits).toBe(0)
  })
  it("applies the supplier minimum", () => {
    expect(suggestOrder({ target: 30, usableOnHand: 0, outstanding: 0, packFactor: 24, minOrderQty: 3 })).toMatchObject({ purchaseUnits: 3, belowMinimum: true })
  })
})
