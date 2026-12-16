export const DECREASE_TYPES = ["waste", "spoilage", "spill", "breakage", "loss", "retirement", "consumption", "supplier_return"] as const
export type DecreaseType = (typeof DECREASE_TYPES)[number]

export const CONDITIONS = ["usable", "damaged", "expired", "quarantined", "retired"] as const
export type StockCondition = (typeof CONDITIONS)[number]

export const DECREASE_LABELS: Record<DecreaseType, string> = {
  waste: "Waste",
  spoilage: "Spoilage",
  spill: "Spill",
  breakage: "Breakage",
  loss: "Loss",
  retirement: "Retire",
  consumption: "Consumption",
  supplier_return: "Return to supplier",
}

export const CONDITION_LABELS: Record<StockCondition, string> = {
  usable: "Usable",
  damaged: "Damaged",
  expired: "Expired",
  quarantined: "Quarantined",
  retired: "Retired",
}

/** Consumable-only movement types; the database rejects these for reusable items. */
export const CONSUMABLE_ONLY: readonly DecreaseType[] = ["consumption", "waste", "spoilage", "spill"]

/** Types that need a reason or note so losses stay traceable. */
export const NEEDS_REASON: readonly DecreaseType[] = ["waste", "spoilage", "spill", "breakage", "loss", "retirement"]
