import { requireAdmin } from "@/lib/admin/guard"
import { AdminShell } from "@/components/admin/admin-shell"
import { InventoryHeader } from "@/components/admin/inventory/inventory-subnav"
import { ProductsTable, type ProductRow, type VendorOption } from "@/components/admin/inventory/products-table"
import type { CategoryOption } from "@/components/admin/inventory/item-setup-form"

export const metadata = {
  title: "Products | Admin",
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

export default async function ProductsPage() {
  const { email, supabase } = await requireAdmin("inventory.manage")

  const [
    { data: products, error },
    { data: locations },
    { data: vendors },
    { data: setupCats },
    { data: setupSubs },
  ] = await Promise.all([
    supabase
      .from("bar_products")
      .select(
        "id, sku, brand, name, container_size, units_per_case, order_unit, vendor, vendor_id, category, category_id, subcategory_id, status, notes, bar_product_locations(location_id, is_stocked, par_level)",
      )
      .order("sort_order")
      .order("brand"),
    supabase.from("locations").select("id, name, is_active").order("sort_order"),
    supabase.from("vendors").select("id, name, code, is_active").order("name"),
    supabase.from("inventory_categories").select("id, name, default_frequency, is_active").order("name"),
    supabase
      .from("inventory_subcategories")
      .select("id, category_id, name, code, is_active, frequency_override")
      .order("name"),
  ])

  const categories: CategoryOption[] = (setupCats ?? []).map((c) => ({
    id: c.id,
    name: c.name,
    default_frequency: c.default_frequency,
    is_active: c.is_active,
    subcategories: (setupSubs ?? []).filter((s) => s.category_id === c.id),
  }))

  return (
    <AdminShell email={email}>
      <InventoryHeader
        title="Products"
        description="Every product we stock across food, bar, cleaning, disposables, and more. Pars and count schedules are set on each product and its category; Discontinue items drop off counts once they reach zero."
      />
      {error ? (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
          Could not load products: {error.message}
        </p>
      ) : (
        <ProductsTable
          products={(products ?? []) as ProductRow[]}
          locations={(locations ?? []) as { id: number; name: string; is_active: boolean }[]}
          vendors={(vendors ?? []) as VendorOption[]}
          categories={categories}
        />
      )}
    </AdminShell>
  )
}
