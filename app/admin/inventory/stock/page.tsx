import { requireAdmin, currentPermissions } from "@/lib/admin/guard"
import { INVENTORY_VIEW, hasAny } from "@/lib/admin/permissions"
import { AdminShell } from "@/components/admin/admin-shell"
import { InventoryHeader } from "@/components/admin/inventory/inventory-subnav"
import { StockTable, type StockItem, type StockArea, type StockLocation } from "@/components/admin/inventory/stock-table"
import { isBaseUnit } from "@/lib/inventory/units"
import type { StockCondition } from "@/lib/inventory/stock"

export const metadata = {
  title: "Stock | Admin",
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

type ProductRow = {
  id: string
  brand: string | null
  name: string
  status: string
  item_kind: "consumable" | "reusable"
  base_unit: string
  category_id: number | null
  inventory_categories: { name: string; sort_order: number } | null
  inventory_subcategories: { name: string } | null
  item_units: { name: string; factor: number }[]
}

type BalanceRow = {
  product_id: string
  location_id: number
  area_id: string | null
  condition: StockCondition
  qty_base: number
  last_movement_at: string | null
}

export default async function StockPage() {
  const { email, supabase } = await requireAdmin(INVENTORY_VIEW)
  const held = await currentPermissions()

  const [products, balances, locations, areas, lastCounts] = await Promise.all([
    supabase
      .from("bar_products")
      .select(
        "id, brand, name, status, item_kind, base_unit, category_id, inventory_categories(name, sort_order), inventory_subcategories(name), item_units!item_units_product_id_fkey(name, factor)",
      )
      .order("sort_order")
      .order("brand"),
    supabase.from("stock_balances").select("product_id, location_id, area_id, condition, qty_base, last_movement_at"),
    supabase.from("locations").select("id, name, is_active").order("sort_order"),
    supabase.from("storage_areas").select("id, location_id, name, sort_order, is_active").order("sort_order"),
    supabase
      .from("inventory_counts")
      .select("location_id, submitted_at")
      .eq("status", "submitted")
      .order("submitted_at", { ascending: false }),
  ])

  const error = products.error ?? balances.error ?? locations.error ?? areas.error

  const lastCountByLocation: Record<number, string> = {}
  for (const c of (lastCounts.data ?? []) as { location_id: number; submitted_at: string }[]) {
    lastCountByLocation[c.location_id] ??= c.submitted_at
  }

  const balanceRows = (balances.data ?? []) as BalanceRow[]
  const items: StockItem[] = ((products.data ?? []) as unknown as ProductRow[]).map((p) => ({
    id: p.id,
    name: [p.brand, p.name].filter(Boolean).join(" "),
    status: p.status,
    kind: p.item_kind,
    baseUnit: isBaseUnit(p.base_unit) ? p.base_unit : "each",
    category: p.inventory_categories?.name ?? "Uncategorized",
    categorySort: p.inventory_categories?.sort_order ?? 99,
    subcategory: p.inventory_subcategories?.name ?? null,
    units: p.item_units.map((u) => ({ name: u.name, factor: Number(u.factor) })),
    balances: balanceRows
      .filter((b) => b.product_id === p.id && Number(b.qty_base) !== 0)
      .map((b) => ({
        locationId: b.location_id,
        areaId: b.area_id,
        condition: b.condition,
        qtyBase: Number(b.qty_base),
        lastMovementAt: b.last_movement_at,
      })),
  }))

  return (
    <AdminShell email={email}>
      <InventoryHeader
        title="Stock"
        description="Usable stock on hand from the movement ledger. Damaged, expired, quarantined, and retired stock is shown separately and never counts toward ordering."
      />
      {error ? (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
          Could not load stock: {error.message}
        </p>
      ) : (
        <StockTable
          items={items}
          locations={(locations.data ?? []).filter((l) => l.is_active) as StockLocation[]}
          areas={(areas.data ?? []).filter((a) => a.is_active) as StockArea[]}
          lastCountByLocation={lastCountByLocation}
          can={{
            record: hasAny(held, "inventory.count"),
            adjust: hasAny(held, "inventory.adjust"),
            returns: hasAny(held, "orders.manage"),
          }}
        />
      )}
    </AdminShell>
  )
}
