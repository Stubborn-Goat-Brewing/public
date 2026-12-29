import Link from "next/link"
import { requireAdmin } from "@/lib/admin/guard"
import { COUNTS_VIEW, hasAny } from "@/lib/admin/permissions"
import { AdminShell } from "@/components/admin/admin-shell"
import { InventoryHeader } from "@/components/admin/inventory/inventory-subnav"
import { RoutineRunList, type RunCard } from "@/components/admin/inventory/routine-run-list"
import { Button } from "@/components/ui/button"
import {
  describeSchedule,
  isRunOverdue,
  staffName,
  todayInBarTz,
  type RoutineSchedule,
  type StaffOption,
} from "@/lib/inventory/routines"

export const metadata = {
  title: "Checklists | Admin",
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

interface RunRow {
  id: string
  due_on: string
  completed_at: string | null
  completed_by_email: string | null
  count_id: string | null
  skipped_at: string | null
  assignee_id: string | null
  routine:
    | (RoutineSchedule & {
        id: string
        name: string
        routine_type: "check" | "count"
        location_id: number
        is_active: boolean
        grace_days: number
        assignee_role_key: string | null
      })
    | null
  count: { status: string } | null
}

export default async function ChecklistsPage() {
  const { email, userId, supabase, permissions } = await requireAdmin(COUNTS_VIEW)
  const canRun = hasAny(permissions, "inventory.count")
  const canManage = hasAny(permissions, "inventory.manage")

  const { data: locations } = await supabase.from("locations").select("id, name").eq("is_active", true).order("id")
  const sites = (locations ?? []) as { id: number; name: string }[]

  // Creates this period's run for every active routine; idempotent, so it is safe on every visit.
  if (canRun) await Promise.all(sites.map((s) => supabase.rpc("ensure_routine_runs", { p_location_id: s.id })))

  const since = new Date(Date.now() - 45 * 86_400_000).toISOString().slice(0, 10)
  const [{ data: runs }, { data: staffRows }, { data: roleRows }] = await Promise.all([
    supabase
      .from("routine_runs")
      .select(
        "id, due_on, completed_at, completed_by_email, count_id, skipped_at, assignee_id, routine:count_routines(id, name, routine_type, frequency, weekday, month_day, location_id, is_active, grace_days, assignee_role_key), count:inventory_counts!routine_runs_count_id_fkey(status)",
      )
      .gte("due_on", since)
      .order("due_on", { ascending: false })
      .limit(500),
    supabase.rpc("assignable_staff"),
    supabase.from("staff_roles").select("key, name"),
  ])
  const staff = (staffRows ?? []) as StaffOption[]
  const staffById = new Map(staff.map((s) => [s.user_id, staffName(s)]))
  const roleByKey = new Map((roleRows ?? []).map((r) => [r.key as string, r.name as string]))

  const rows = ((runs ?? []) as unknown as RunRow[]).filter((r) => r.routine && !r.skipped_at)
  const latestDue = new Map<string, string>()
  for (const r of rows) {
    const key = r.routine!.id
    if (!latestDue.has(key) || latestDue.get(key)! < r.due_on) latestDue.set(key, r.due_on)
  }
  const today = todayInBarTz()

  const toCard = (r: RunRow): RunCard => {
    const routine = r.routine!
    const overdue = !r.completed_at && isRunOverdue(r.due_on, routine.grace_days, today, latestDue.get(routine.id))
    return {
      id: r.id,
      name: routine.name,
      type: routine.routine_type,
      schedule: describeSchedule(routine),
      dueOn: r.due_on,
      state: r.completed_at ? "done" : overdue ? "overdue" : r.due_on === today ? "today" : "open",
      completedAt: r.completed_at,
      completedBy: r.completed_by_email,
      countId: r.count_id,
      countOpen: r.count?.status === "draft",
      locationId: routine.location_id,
      assigneeId: r.assignee_id,
      assigneeName: r.assignee_id ? (staffById.get(r.assignee_id) ?? "Former staff member") : null,
      roleName: routine.assignee_role_key ? (roleByKey.get(routine.assignee_role_key) ?? null) : null,
    }
  }

  return (
    <AdminShell email={email}>
      <InventoryHeader
        title="Checklists"
        description="Daily quick checks and scheduled counts for each site. Missed ones stay here as overdue until someone finishes them."
        actions={
          canManage ? (
            <Button asChild variant="outline" size="sm">
              <Link href="/admin/inventory/setup#routines">Edit schedules</Link>
            </Button>
          ) : null
        }
      />
      {sites.length === 0 ? <p className="text-sm text-muted-foreground">No active locations.</p> : null}
      <div className="flex flex-col gap-10">
        {sites.map((site) => {
          const siteRuns = rows.filter((r) => r.routine!.location_id === site.id)
          const open = siteRuns
            .filter((r) => !r.completed_at && r.routine!.is_active)
            .map(toCard)
            .sort((a, b) => rank(a.state) - rank(b.state) || a.dueOn.localeCompare(b.dueOn))
          const done = siteRuns.filter((r) => r.completed_at).slice(0, 10).map(toCard)
          return (
            <section key={site.id} aria-labelledby={`site-${site.id}`} className="flex flex-col gap-4">
              <h2 id={`site-${site.id}`} className="text-lg font-semibold text-foreground">
                {site.name}
              </h2>
              <RoutineRunList
                open={open}
                done={done}
                canRun={canRun}
                canDelete={canManage}
                canAssign={canManage}
                staff={staff}
                viewerId={userId}
                emptyHint={
                  canManage
                    ? "Nothing due. Add schedules in Setup to put checklists on a calendar."
                    : "Nothing due right now."
                }
              />
            </section>
          )
        })}
      </div>
    </AdminShell>
  )
}

function rank(state: RunCard["state"]) {
  return state === "overdue" ? 0 : state === "today" ? 1 : 2
}
