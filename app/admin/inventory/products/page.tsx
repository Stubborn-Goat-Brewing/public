import { requireAdmin } from "@/lib/admin/guard"
import { AdminShell } from "@/components/admin/admin-shell"
import { InventoryHeader, InventorySubnav } from "@/components/admin/inventory/inventory-subnav"
import { ProductsTable, type ProductRow, type VendorOption } from "@/components/admin/inventory/products-table"

export const metadata = {
  title: "Bar Products | Admin",
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

export default async function ProductsPage() {
  const { email, supabase } = await requireAdmin()

  const [{ data: products, error }, { data: locations }, { data: vendors }] = await Promise.all([
    supabase
      .from("bar_products")
      .select(
        "id, sku, brand, name, container_size, units_per_case, vendor, vendor_id, category, status, notes, bar_product_locations(location_id, is_stocked, par_level)",
      )
      .order("sort_order")
      .order("brand"),
    supabase.from("locations").select("id, name").eq("is_active", true).order("sort_order"),
    supabase.from("vendors").select("id, name, code, is_active").order("name"),
  ])

  return (
    <AdminShell email={email}>
      <InventoryHeader
        title="Bar products"
        description="The master list counted each week. Par levels are set per location; Discontinue items drop off counts once they reach zero."
      />
      <InventorySubnav />
      {error ? (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
          Could not load products: {error.message}
        </p>
      ) : (
        <ProductsTable
          products={(products ?? []) as ProductRow[]}
          locations={(locations ?? []) as { id: number; name: string }[]}
          vendors={(vendors ?? []) as VendorOption[]}
        />
      )}
    </AdminShell>
  )
}
