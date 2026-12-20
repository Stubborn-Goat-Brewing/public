import type { BaseUnit, CountMethod } from "@/lib/inventory/units"

export const ITEM_KINDS = ["consumable", "reusable"] as const
export type ItemKind = (typeof ITEM_KINDS)[number]
export const ITEM_KIND_LABELS: Record<ItemKind, string> = {
  consumable: "Consumable (used up)",
  reusable: "Reusable (broken, lost, or retired)",
}

export const FREQUENCIES = ["daily", "weekly", "monthly"] as const
export type Frequency = (typeof FREQUENCIES)[number]
export const FREQUENCY_LABELS: Record<Frequency, string> = { daily: "Daily", weekly: "Weekly", monthly: "Monthly" }

export const AREA_TYPES = ["bar", "kitchen", "walk_in", "freezer", "dry", "cleaning", "service_station", "storage"] as const
export type AreaType = (typeof AREA_TYPES)[number]
export const AREA_TYPE_LABELS: Record<AreaType, string> = {
  bar: "Bar",
  kitchen: "Kitchen",
  walk_in: "Walk-in cooler",
  freezer: "Freezer",
  dry: "Dry storage",
  cleaning: "Cleaning storage",
  service_station: "Service station",
  storage: "Other storage",
}

export const COUNT_METHODS: readonly CountMethod[] = ["units", "packs", "partial", "weight", "volume", "keg"]
export const COUNT_METHOD_LABELS: Record<CountMethod, string> = {
  units: "Individual units",
  packs: "Packs + loose units",
  partial: "Sealed + partial container",
  weight: "Weight (scale, with tare)",
  volume: "Measured volume",
  keg: "Keg (full + partial or weight)",
}

export const WEIGHT_UNITS = ["g", "kg", "oz_wt", "lb"] as const satisfies readonly BaseUnit[]

export function slugify(name: string) {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
}
