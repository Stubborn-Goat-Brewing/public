import { requireAdmin } from "@/lib/admin/guard"
import { AdminShell } from "@/components/admin/admin-shell"
import { InventoryHeader } from "@/components/admin/inventory/inventory-subnav"
import { CompanyProfileForm, type CompanyProfile } from "@/components/admin/settings/company-profile-form"
import { LocationsTable, type LocationRecord } from "@/components/admin/settings/locations-table"

export const metadata = {
  title: "Company | Admin",
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

export default async function CompanySettingsPage() {
  const { email, supabase } = await requireAdmin("settings.manage")

  const [orgRes, locRes] = await Promise.all([
    supabase.from("organizations").select("legal_name, dba_name, fein").order("created_at").limit(1).maybeSingle(),
    supabase.from("locations").select("id, name, address, phone, is_active, timezone").order("sort_order"),
  ])

  const loadError = orgRes.error ?? locRes.error

  return (
    <AdminShell email={email}>
      <InventoryHeader title="Company" description="Legal details and the locations used across the admin." />

      {loadError ? (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
          Could not load company settings: {loadError.message}
        </p>
      ) : (
        <div className="flex flex-col gap-10">
          <section aria-labelledby="company-heading" className="flex flex-col gap-4">
            <div className="flex flex-col gap-1">
              <h2 id="company-heading" className="text-lg font-semibold text-foreground">
                Company details
              </h2>
              <p className="text-pretty text-sm leading-relaxed text-muted-foreground">
                Used on orders, vendor paperwork, and anywhere the business needs its legal identity.
              </p>
            </div>
            <CompanyProfileForm
              profile={(orgRes.data as CompanyProfile | null) ?? { legal_name: null, dba_name: null, fein: null }}
            />
          </section>

          <section aria-labelledby="locations-heading" className="flex flex-col gap-4">
            <div className="flex flex-col gap-1">
              <h2 id="locations-heading" className="text-lg font-semibold text-foreground">
                Locations
              </h2>
              <p className="text-pretty text-sm leading-relaxed text-muted-foreground">
                Taproom locations used across the admin. Operating hours are set under Hours &amp; Closures.
              </p>
            </div>
            <LocationsTable locations={(locRes.data ?? []) as LocationRecord[]} />
          </section>
        </div>
      )}
    </AdminShell>
  )
}
