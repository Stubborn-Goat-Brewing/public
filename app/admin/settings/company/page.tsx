import { requireAdmin } from "@/lib/admin/guard"
import { AdminShell } from "@/components/admin/admin-shell"
import { InventoryHeader } from "@/components/admin/inventory/inventory-subnav"
import { CompanyProfileForm, type CompanyProfile } from "@/components/admin/settings/company-profile-form"
import { LocationsTable, type LocationRecord } from "@/components/admin/settings/locations-table"
import { ClosedDaysPanel } from "@/components/admin/calendar/closed-days-panel"
import { todayInBarTz } from "@/lib/inventory/routines"
import type { ClosedDayRow } from "@/lib/ops/calendar"
import type { HoursRow } from "@/lib/ops/hours"

export const metadata = {
  title: "Company | Admin",
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

export default async function CompanySettingsPage() {
  const { email, supabase } = await requireAdmin("settings.manage")
  const today = todayInBarTz()

  const [orgRes, locRes, hoursRes, closuresRes] = await Promise.all([
    supabase.from("organizations").select("legal_name, dba_name, fein").order("created_at").limit(1).maybeSingle(),
    supabase.from("locations").select("id, name, address, phone, is_active, timezone").order("sort_order"),
    supabase.from("location_hours").select("location_id, weekday, opens_at, closes_at"),
    supabase
      .from("closed_days")
      .select("id, location_id, starts_on, ends_on, name, notes")
      .gte("ends_on", today)
      .order("starts_on")
      .limit(100),
  ])

  const loadError = orgRes.error ?? locRes.error ?? hoursRes.error ?? closuresRes.error
  const locations = (locRes.data ?? []) as LocationRecord[]
  const hoursByLocation = new Map<number, HoursRow[]>()
  for (const h of (hoursRes.data ?? []) as (HoursRow & { location_id: number })[]) {
    const list = hoursByLocation.get(h.location_id) ?? []
    list.push(h)
    hoursByLocation.set(h.location_id, list)
  }
  const nameOf = new Map(locations.map((l) => [l.id, l.name]))

  return (
    <AdminShell email={email}>
      <InventoryHeader
        title="Company"
        description="Legal details, locations, operating hours, and the days each location is closed."
      />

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
                Locations and hours
              </h2>
              <p className="text-pretty text-sm leading-relaxed text-muted-foreground">
                Taproom locations used across the admin, with each one&apos;s normal weekly operating hours.
              </p>
            </div>
            <LocationsTable
              locations={locations.map((l) => ({ ...l, hours: hoursByLocation.get(l.id) ?? [] }))}
            />
          </section>

          <ClosedDaysPanel
            closures={((closuresRes.data ?? []) as ClosedDayRow[]).map((c) => ({
              ...c,
              locationName: c.location_id === null ? null : (nameOf.get(c.location_id) ?? "Unknown location"),
            }))}
            locations={locations.map((l) => ({ id: l.id, name: l.name }))}
            canManage
            today={today}
            className="flex flex-col gap-4"
          />
        </div>
      )}
    </AdminShell>
  )
}
