import Link from "next/link"
import { ArrowRight } from "lucide-react"
import { requireAdmin } from "@/lib/admin/guard"
import { loadStaffNames } from "@/lib/admin/staff-names"
import { AdminShell } from "@/components/admin/admin-shell"
import { InventoryHeader } from "@/components/admin/inventory/inventory-subnav"
import { InventoryAlerts } from "@/components/admin/inventory/inventory-alerts"
import { StartInventoryButton } from "@/components/admin/inventory/start-count-button"
import { Button } from "@/components/ui/button"
import { formatCountDate } from "@/lib/inventory/format"

export const metadata = {
  title: "Inventory | Admin",
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

interface LocationRow {
  id: number
  name: string
}

interface CountSummary {
  id: string
  location_id: number
  count_date: string
  status: "draft" | "submitted"
  submitted_at: string | null
  submitted_by_email: string | null
  inventory_count_lines: { on_hand: number | null; qty_base: number | null }[]
}

export default async function InventoryOverviewPage() {
  const { email, supabase, permissions } = await requireAdmin(["inventory.count", "inventory.manage", "orders.manage"])

  const [locationsRes, draftsRes, recentRes] = await Promise.all([
    supabase.from("locations").select("id, name").eq("is_active", true).order("sort_order"),
    supabase
      .from("inventory_counts")
      .select("id, location_id, count_date, status, submitted_at, submitted_by_email, inventory_count_lines(on_hand, qty_base)")
      .eq("status", "draft"),
    supabase
      .from("inventory_counts")
      .select("id, location_id, count_date, status, submitted_at, submitted_by_email")
      .eq("status", "submitted")
      .order("count_date", { ascending: false })
      .order("submitted_at", { ascending: false })
      .limit(50),
  ])

  const locations = (locationsRes.data ?? []) as LocationRow[]
  const drafts = (draftsRes.data ?? []) as CountSummary[]
  const recent = (recentRes.data ?? []) as Omit<CountSummary, "inventory_count_lines">[]
  const nameOf = await loadStaffNames(supabase, recent.map((c) => c.submitted_by_email))
  const loadError = locationsRes.error ?? draftsRes.error ?? recentRes.error

  return (
    <AdminShell email={email}>
      <InventoryHeader
        title="Inventory"
        description="Weekly counts and stock levels for each location."
        actions={
          <StartInventoryButton
            locations={locations.map((l) => ({
              id: l.id,
              name: l.name,
              draftId: drafts.find((d) => d.location_id === l.id)?.id ?? null,
            }))}
          />
        }
      />

      {loadError ? (
        <p role="alert" className="mb-6 rounded-md border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
          Could not load inventory: {loadError.message}
        </p>
      ) : null}

      <InventoryAlerts supabase={supabase} permissions={permissions} />

      <section aria-labelledby="locations-heading" className="mb-10">
        <h2 id="locations-heading" className="sr-only">
          Locations
        </h2>
        <ul className="grid gap-4 md:grid-cols-2">
          {locations.map((location) => {
            const draft = drafts.find((d) => d.location_id === location.id)
            const last = recent.find((c) => c.location_id === location.id)
            const counted = draft?.inventory_count_lines.filter((l) => l.on_hand !== null || l.qty_base !== null).length ?? 0
            const total = draft?.inventory_count_lines.length ?? 0

            return (
              <li key={location.id} className="flex flex-col gap-4 rounded-lg border border-border bg-card p-5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-lg font-semibold text-card-foreground">{location.name}</h3>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {last ? (
                        <>
                          Last count{" "}
                          <Link href={`/admin/inventory/counts/${last.id}`} className="font-medium text-foreground underline-offset-4 hover:underline">
                            {formatCountDate(last.count_date)}
                          </Link>
                          {last.submitted_by_email ? ` by ${nameOf(last.submitted_by_email)}` : null}
                        </>
                      ) : (
                        "No counts submitted yet"
                      )}
                    </p>
                  </div>
                </div>

                {draft ? (
                  <div className="flex flex-col gap-3">
                    <div>
                      <div className="mb-1.5 flex justify-between text-sm">
                        <span className="font-medium text-foreground">
                          Count in progress · {formatCountDate(draft.count_date)}
                        </span>
                        <span className="tabular-nums text-muted-foreground">
                          {counted}/{total}
                        </span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                        <div className="h-full bg-primary" style={{ width: `${total ? (counted / total) * 100 : 0}%` }} />
                      </div>
                    </div>
                    <Button asChild>
                      <Link href={`/admin/inventory/counts/${draft.id}`}>
                        Continue count
                        <ArrowRight className="ml-1.5 h-4 w-4" aria-hidden="true" />
                      </Link>
                    </Button>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">No count in progress.</p>
                )}
              </li>
            )
          })}
        </ul>
      </section>
    </AdminShell>
  )
}
