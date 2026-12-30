/** Mirrors `public.staff_permissions` in the database. */
export const PERMISSIONS = [
  "users.manage",
  "settings.manage",
  "hours.manage",
  "audit.view",
  "inventory.count",
  "inventory.manage",
  "orders.manage",
  "events.manage",
  "inventory.adjust",
  "invoices.pay",
  "invoices.approve",
] as const

export type Permission = (typeof PERMISSIONS)[number]

/** Finance: checking and approving invoices, and paying them. */
export const FINANCE_VIEW: Permission[] = ["invoices.approve", "invoices.pay"]

/** Anyone who can see any part of the inventory workflow. */
export const INVENTORY_VIEW: Permission[] = ["inventory.count", "inventory.manage", "orders.manage"]
export const COUNTS_VIEW: Permission[] = ["inventory.count", "inventory.manage"]

/** True when the user holds at least one of the required permissions. */
export function hasAny(held: readonly Permission[], required: Permission | readonly Permission[]) {
  const list = typeof required === "string" ? [required] : required
  return list.length === 0 || list.some((p) => held.includes(p))
}
