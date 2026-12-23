import Link from "next/link"
import { requireAdmin } from "@/lib/admin/guard"
import { AdminShell } from "@/components/admin/admin-shell"
import { InventoryHeader } from "@/components/admin/inventory/inventory-subnav"
import { OrderSuggestions, type SuggestionRow } from "@/components/admin/inventory/order-suggestions"
import { Button } from "@/components/ui/button"

export const metadata = {
  title: "Order suggestions | Admin",
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

const NUMERIC_FIELDS = [
  "pack_factor",
  "min_order_qty",
  "unit_cost",
  "target_base",
  "usable_base",
  "outstanding_base",
  "draft_base",
  "need_base",
  "suggested_units",
  "suggested_base",
  "est_cost",
] as const

const MEASURE_UNITS = new Set(["ml", "l", "oz", "fl oz", "floz", "g", "kg", "lb", "lbs", "gal", "qt", "pt"])

/**
 * The single-container unit staff think in (bottle, can, each). Measured bases like mL
 * use the smallest defined unit; count bases like "each" are already single containers.
 */
function eachUnit(baseUnit: string, units: { name: string; factor: number }[]) {
  const candidates = units.filter((u) => u.factor > 0)
  if (baseUnit && !MEASURE_UNITS.has(baseUnit.trim().toLowerCase())) candidates.push({ name: baseUnit, factor: 1 })
  const smallest = candidates.sort((a, b) => a.factor - b.factor)[0]
  return smallest ?? { name: baseUnit || "each", factor: 1 }
}

export default async function OrderSuggestionsPage({ searchParams }: { searchParams: Promise<{ location?: string }> }) {
  const { email, supabase } = await requireAdmin("orders.manage")
  const { location } = await searchParams

  const { data: locations } = await supabase.from("locations").select("id, name").order("sort_order")
  const locationList = (locations ?? []) as { id: number; name: string }[]
  const requested = Number(location)
  const locationId = locationList.some((l) => l.id === requested) ? requested : (locationList[0]?.id ?? null)

  const [{ data, error }, { data: vendors }] = await Promise.all([
    locationId == null
      ? Promise.resolve({ data: [], error: null })
      : supabase.rpc("order_suggestions", { p_location: locationId }),
    supabase.from("vendors").select("id, name").eq("is_active", true).order("name"),
  ])

  const rawRows = (data ?? []) as Record<string, unknown>[]
  const productIds = [...new Set(rawRows.map((r) => String(r.product_id)))]
  const [{ data: itemUnits }, { data: productCats }, { data: categories }, { data: subcategories }] = await Promise.all([
    productIds.length
      ? supabase.from("item_units").select("product_id, name, factor").in("product_id", productIds)
      : Promise.resolve({ data: [] }),
    productIds.length
      ? supabase.from("products").select("id, category_id, subcategory_id").in("id", productIds)
      : Promise.resolve({ data: [] }),
    supabase.from("inventory_categories").select("id, name").eq("is_active", true).order("name"),
    supabase.from("inventory_subcategories").select("id, name, category_id").eq("is_active", true).order("name"),
  ])
  const catByProduct = new Map(
    ((productCats ?? []) as { id: string; category_id: number | null; subcategory_id: number | null }[]).map((p) => [
      p.id,
      p,
    ]),
  )
  const unitsByProduct = new Map<string, { name: string; factor: number }[]>()
  for (const u of (itemUnits ?? []) as { product_id: string; name: string; factor: number | string }[]) {
    const list = unitsByProduct.get(u.product_id) ?? []
    list.push({ name: u.name, factor: Number(u.factor) })
    unitsByProduct.set(u.product_id, list)
  }

  const rows: SuggestionRow[] = rawRows
    .map((r) => {
      const row = { ...r } as Record<string, unknown>
      for (const f of NUMERIC_FIELDS) row[f] = r[f] == null ? null : Number(r[f])
      const each = eachUnit(String(r.base_unit ?? ""), unitsByProduct.get(String(r.product_id)) ?? [])
      row.each_unit_name = each.name
      row.each_factor = each.factor
      const cat = catByProduct.get(String(r.product_id))
      row.category_id = cat?.category_id ?? null
      row.subcategory_id = cat?.subcategory_id ?? null
      return row as unknown as SuggestionRow
    })
    .sort((a, b) => a.product_label.localeCompare(b.product_label))

  return (
    <AdminShell email={email}>
      <InventoryHeader
        title="Order suggestions"
        description="What to order to get back to target, after usable stock and anything already on the way. Adjust quantities, then create one draft order per supplier."
        actions={
          <Button asChild variant="outline">
            <Link href="/admin/inventory/orders">All orders</Link>
          </Button>
        }
      />
      {error ? (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
          Could not load suggestions: {error.message}
        </p>
      ) : locationId == null ? (
        <p className="text-sm text-muted-foreground">Add a location first.</p>
      ) : (
        <OrderSuggestions
          key={locationId}
          rows={rows}
          locations={locationList}
          locationId={locationId}
          vendors={(vendors ?? []) as { id: string; name: string }[]}
          categories={(categories ?? []) as { id: number; name: string }[]}
          subcategories={(subcategories ?? []) as { id: number; name: string; category_id: number }[]}
        />
      )}
    </AdminShell>
  )
}
