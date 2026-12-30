import { requireAdmin } from "@/lib/admin/guard"
import { AdminShell } from "@/components/admin/admin-shell"
import { InventoryHeader } from "@/components/admin/inventory/inventory-subnav"
import { LocationHoursList } from "@/components/admin/settings/location-hours-list"
import { ClosedDaysPanel } from "@/components/admin/settings/closed-days-panel"
import { todayInBarTz } from "@/lib/inventory/routines"
import type { ClosedDayRow } from "@/lib/ops/calendar"
import type { HoursRow } from "@/lib/ops/hours"

export const metadata = {
  title: "Hours & Closures | Admin",
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

export default async function HoursSettingsPage() {
  const { email, supabase } = await requireAdmin("hours.manage")
  const today = todayInBarTz()

  const [locRes, hoursRes, closuresRes] = await Promise.all([
    supabase.from("locations").select("id, name, is_active").order("sort_order"),
    supabase.from("location_hours").select("location_id, weekday, opens_at, closes_at"),
    supabase
      .from("closed_days")
      .select("id, location_id, starts_on, ends_on, name, notes")
      .gte("ends_on", today)
      .order("starts_on")
      .limit(100),
  ])

  const loadError = locRes.error ?? hoursRes.error ?? closuresRes.error
  const locations = (locRes.data ?? []) as { id: number; name: string; is_active: boolean }[]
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
        title="Hours & Closures"
        description="Each location's normal weekly hours, plus holidays and other days it's closed. Closed days show on the operations calendar."
      />

      {loadError ? (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
          Could not load hours: {loadError.message}
        </p>
      ) : (
        <div className="flex flex-col gap-10">
          <section aria-labelledby="hours-heading" className="flex flex-col gap-4">
            <div className="flex flex-col gap-1">
              <h2 id="hours-heading" className="text-lg font-semibold text-foreground">
                Hours of operation
              </h2>
              <p className="text-pretty text-sm leading-relaxed text-muted-foreground">
                Times are in each location&apos;s own timezone.
              </p>
            </div>
            <LocationHoursList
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
          />
        </div>
      )}
    </AdminShell>
  )
}
