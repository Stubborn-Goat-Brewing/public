import { requireAdmin } from "@/lib/admin/guard"
import { AdminShell } from "@/components/admin/admin-shell"
import { InventoryHeader } from "@/components/admin/inventory/inventory-subnav"
import { LocationsTable, type LocationRecord } from "@/components/admin/settings/locations-table"

export const metadata = {
  title: "Locations | Admin",
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

export default async function LocationsPage() {
  const { email, supabase } = await requireAdmin("settings.manage")
  const { data, error } = await supabase
    .from("locations")
    .select("id, name, address, phone, is_active, timezone")
    .order("sort_order")

  return (
    <AdminShell email={email}>
      <InventoryHeader
        title="Locations"
        description="Taproom locations used across the admin: event locations, inventory counts, orders, and par levels."
      />
      {error ? (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
          Could not load locations: {error.message}
        </p>
      ) : (
        <LocationsTable locations={(data ?? []) as LocationRecord[]} />
      )}
    </AdminShell>
  )
}
