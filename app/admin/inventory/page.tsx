import Link from "next/link"
import { ArrowRight } from "lucide-react"
import { requireAdmin } from "@/lib/admin/guard"
import { loadStaffNames } from "@/lib/admin/staff-names"
import { AdminShell } from "@/components/admin/admin-shell"
import { InventoryHeader } from "@/components/admin/inventory/inventory-subnav"
import { InventoryAlerts } from "@/components/admin/inventory/inventory-alerts"
import { StartInventoryButton, type StartableChecklist } from "@/components/admin/inventory/start-count-button"
import { hasAny } from "@/lib/admin/permissions"
import { Button } from "@/components/ui/button"
import { formatCountDate } from "@/lib/inventory/format"
import { describeChecklistScope, type SetupChecklist } from "@/components/admin/inventory/setup-checklists"
import { isRunOverdue, todayInBarTz } from "@/lib/inventory/routines"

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

interface RunRow {
  id: string
  due_on: string
  count_id: string | null
  routine: {
    id: string
    checklist_id: string | null
    routine_type: "check" | "count"
    location_id: number
    grace_days: number
    is_active: boolean
  } | null
}

type ChecklistRow = SetupChecklist & { sort_order: number }

/** Every count checklist for a location; ones with an open scheduled run there come first, overdue before due. */
function startableChecklists(
  locationId: number,
  checklists: ChecklistRow[],
  runs: RunRow[],
  categoryName: Map<number, string>,
  today: string,
): StartableChecklist[] {
  const due = new Map<string, { dueOn: string; overdue: boolean }>()
  const open = runs.filter(
    (r) => r.routine?.is_active && r.routine.location_id === locationId && r.routine.checklist_id && !r.count_id,
  )
  const latest = new Map<string, string>()
  for (const r of open) {
    const prev = latest.get(r.routine!.id)
    if (!prev || prev < r.due_on) latest.set(r.routine!.id, r.due_on)
  }
  for (const r of open) {
    if (r.due_on > today) continue
    const overdue = isRunOverdue(r.due_on, r.routine!.grace_days, today, latest.get(r.routine!.id))
    const key = r.routine!.checklist_id!
    const prev = due.get(key)
    if (!prev || (overdue && !prev.overdue) || (overdue === prev.overdue && r.due_on < prev.dueOn)) {
      due.set(key, { dueOn: r.due_on, overdue })
    }
  }
  return checklists
    .map((c) => ({
      checklistId: c.id,
      name: c.name,
      scope: describeChecklistScope(c, categoryName),
      dueOn: due.get(c.id)?.dueOn ?? null,
      overdue: due.get(c.id)?.overdue ?? false,
      sortOrder: c.sort_order,
    }))
    .sort(
      (a, b) =>
        Number(b.overdue) - Number(a.overdue) ||
        Number(!!b.dueOn) - Number(!!a.dueOn) ||
        a.sortOrder - b.sortOrder ||
        a.name.localeCompare(b.name),
    )
    .map(({ sortOrder: _s, ...c }) => c)
}

export default async function InventoryOverviewPage() {
  const { email, supabase, permissions } = await requireAdmin(["inventory.count", "inventory.manage", "orders.manage"])

  const canCount = hasAny(permissions, "inventory.count")
  const { data: activeLocations } = await supabase.from("locations").select("id").eq("is_active", true)
  // Creates this period's checklist runs; idempotent, matching the Checklists page.
  if (canCount) {
    await Promise.all(
      (activeLocations ?? []).map((l) => supabase.rpc("ensure_routine_runs", { p_location_id: l.id })),
    )
  }

  const [locationsRes, draftsRes, recentRes, runsRes, checklistsRes, categoriesRes] = await Promise.all([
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
    supabase
      .from("routine_runs")
      .select("id, due_on, count_id, routine:count_routines(id, checklist_id, routine_type, location_id, grace_days, is_active)")
      .is("completed_at", null)
      .is("skipped_at", null)
      .order("due_on", { ascending: true })
      .limit(200),
    supabase
      .from("inventory_checklists")
      .select("id, name, checklist_type, category_ids, include_perishables, include_stations, critical_only, is_active, sort_order")
      .eq("is_active", true)
      .eq("checklist_type", "count"),
    supabase.from("inventory_categories").select("id, name"),
  ])
  const runs = (runsRes.data ?? []) as unknown as RunRow[]
  const countChecklists = (checklistsRes.data ?? []) as ChecklistRow[]
  const categoryName = new Map((categoriesRes.data ?? []).map((c) => [c.id as number, c.name as string]))
  const today = todayInBarTz()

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
              checklists: startableChecklists(l.id, countChecklists, runs, categoryName, today),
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
