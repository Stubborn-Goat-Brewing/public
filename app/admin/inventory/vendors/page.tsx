import { requireAdmin } from "@/lib/admin/guard"
import { AdminShell } from "@/components/admin/admin-shell"
import { InventoryHeader, InventorySubnav } from "@/components/admin/inventory/inventory-subnav"
import { VendorsTable, type Vendor } from "@/components/admin/inventory/vendors-table"

export const metadata = {
  title: "Vendors | Admin",
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

const VENDOR_COLUMNS =
  "id, name, code, contact_name, email, phone, website, account_number, address, ordering_notes, notes, is_active"

export default async function VendorsPage() {
  const { email, supabase } = await requireAdmin()

  const [{ data: vendors, error }, { data: products }] = await Promise.all([
    supabase.from("vendors").select(VENDOR_COLUMNS).order("name"),
    supabase.from("bar_products").select("vendor_id"),
  ])

  const counts = new Map<string, number>()
  for (const p of products ?? []) counts.set(p.vendor_id as string, (counts.get(p.vendor_id as string) ?? 0) + 1)

  return (
    <AdminShell email={email}>
      <InventoryHeader
        title="Vendors"
        description="The distributors and producers we purchase from. Each product is linked to the vendor we currently buy it from."
      />
      <InventorySubnav />
      {error ? (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
          Could not load vendors: {error.message}
        </p>
      ) : (
        <VendorsTable
          vendors={((vendors ?? []) as Vendor[]).map((v) => ({ ...v, product_count: counts.get(v.id) ?? 0 }))}
        />
      )}
    </AdminShell>
  )
}
