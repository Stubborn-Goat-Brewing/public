import type { RoutineType } from "@/lib/inventory/routines"

export interface SetupChecklist {
  id: string
  name: string
  checklist_type: RoutineType
  category_ids: number[]
  include_perishables: boolean
  include_stations: boolean
  critical_only: boolean
  is_active: boolean
}

export function describeChecklistScope(c: SetupChecklist, categoryName: Map<number, string>) {
  const scope = c.category_ids.length
    ? c.category_ids.map((id) => categoryName.get(id) ?? "Unknown").join(", ")
    : c.include_perishables
      ? "Perishables"
      : "All stocked items"
  return [
    scope + (c.include_perishables && c.category_ids.length ? " + perishables" : ""),
    c.include_stations ? "incl. stations" : null,
    c.critical_only ? "critical items only" : null,
  ]
    .filter(Boolean)
    .join(" · ")
}
