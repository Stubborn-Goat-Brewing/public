import Link from "next/link"
import { AlertTriangle, ChevronLeft, ChevronRight } from "lucide-react"
import { requireAdmin } from "@/lib/admin/guard"
import { COUNTS_VIEW, hasAny } from "@/lib/admin/permissions"
import { AdminShell } from "@/components/admin/admin-shell"
import { InventoryHeader } from "@/components/admin/inventory/inventory-subnav"
import { RoutineRunList, type RunCard } from "@/components/admin/inventory/routine-run-list"
import { ChecklistWeek, type WeekDay, type WeekEntry } from "@/components/admin/inventory/checklist-week"
import { ChecklistMonth, type MonthDay } from "@/components/admin/inventory/checklist-month"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  addDaysIso,
  describeSchedule,
  isIsoDate,
  isRunOverdue,
  isScheduledOn,
  staffName,
  todayInBarTz,
  weekStartIso,
  type RoutineSchedule,
  type StaffOption,
} from "@/lib/inventory/routines"

export const metadata = {
  title: "Calendar | Admin",
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

type View = "week" | "month"

type RoutineRow = RoutineSchedule & {
  id: string
  name: string
  routine_type: "check" | "count"
  location_id: number
  is_active: boolean
  grace_days: number
  assignee_role_key: string | null
}

interface RunRow {
  id: string
  due_on: string
  completed_at: string | null
  completed_by_email: string | null
  count_id: string | null
  skipped_at: string | null
  skip_reason: string | null
  assignee_id: string | null
  routine: RoutineRow | null
  count: { status: string } | null
}

interface ScheduleRow extends RoutineRow {
  default_assignee_id: string | null
}

const RUN_SELECT =
  "id, due_on, completed_at, completed_by_email, count_id, skipped_at, skip_reason, assignee_id, routine:count_routines(id, name, routine_type, frequency, weekday, month_day, location_id, is_active, grace_days, assignee_role_key), count:inventory_counts!routine_runs_count_id_fkey(status)"

const BASE = "/admin/inventory/checklists"
const ATTENTION_LOOKBACK_DAYS = 45

export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; week?: string; month?: string }>
}) {
  const { email, userId, supabase, permissions } = await requireAdmin(COUNTS_VIEW)
  const canRun = hasAny(permissions, "inventory.count")
  const canManage = hasAny(permissions, "inventory.manage")
  const params = await searchParams
  const view: View = params.view === "month" ? "month" : "week"
  const isMonth = view === "month"
  const today = todayInBarTz()

  const { data: locations } = await supabase.from("locations").select("id, name").eq("is_active", true).order("id")
  const sites = (locations ?? []) as { id: number; name: string }[]

  // Creates this period's run for every active routine; idempotent, so it is safe on every visit.
  if (canRun) await Promise.all(sites.map((s) => supabase.rpc("ensure_routine_runs", { p_location_id: s.id })))

  const monthKey = /^\d{4}-(0[1-9]|1[0-2])$/.test(params.month ?? "") ? params.month! : today.slice(0, 7)
  const monthFirst = `${monthKey}-01`
  const monthLast = lastDayOfMonth(monthKey)
  const rangeStart = isMonth ? weekStartIso(monthFirst) : weekStartIso(isIsoDate(params.week) ? params.week : today)
  const rangeEnd = isMonth ? addDaysIso(weekStartIso(monthLast), 6) : addDaysIso(rangeStart, 6)
  const dayCount = daysBetween(rangeStart, rangeEnd) + 1

  const attentionSince = addDaysIso(today, -ATTENTION_LOOKBACK_DAYS)
  const fetchStart = rangeStart < attentionSince ? rangeStart : attentionSince
  const fetchEnd = rangeEnd > today ? rangeEnd : today

  const [{ data: staffRows }, { data: roleRows }, { data: runs }, { data: schedules }] = await Promise.all([
    supabase.rpc("assignable_staff"),
    supabase.from("staff_roles").select("key, name"),
    supabase
      .from("routine_runs")
      .select(RUN_SELECT)
      .gte("due_on", fetchStart)
      .lte("due_on", fetchEnd)
      .order("due_on")
      .limit(5000),
    supabase
      .from("count_routines")
      .select(
        "id, name, routine_type, frequency, weekday, month_day, location_id, is_active, grace_days, assignee_role_key, default_assignee_id",
      )
      .eq("is_active", true)
      .order("name"),
  ])

  const staff = (staffRows ?? []) as StaffOption[]
  const staffById = new Map(staff.map((s) => [s.user_id, staffName(s)]))
  const roleByKey = new Map((roleRows ?? []).map((r) => [r.key as string, r.name as string]))
  const responsibleFor = (assigneeId: string | null, roleKey: string | null) =>
    assigneeId
      ? (staffById.get(assigneeId) ?? "Former staff member")
      : roleKey
        ? `Anyone with ${roleByKey.get(roleKey) ?? "the role"}`
        : null

  const runRows = ((runs ?? []) as unknown as RunRow[]).filter((r) => r.routine)
  const scheduleRows = (schedules ?? []) as ScheduleRow[]

  const latestDue = new Map<string, string>()
  for (const r of runRows) {
    if (r.skipped_at) continue
    const key = r.routine!.id
    if (!latestDue.has(key) || latestDue.get(key)! < r.due_on) latestDue.set(key, r.due_on)
  }
  const isOverdue = (r: RunRow) =>
    !r.completed_at && isRunOverdue(r.due_on, r.routine!.grace_days, today, latestDue.get(r.routine!.id))

  const toCard = (r: RunRow): RunCard => {
    const routine = r.routine!
    return {
      id: r.id,
      name: routine.name,
      type: routine.routine_type,
      schedule: describeSchedule(routine),
      dueOn: r.due_on,
      state: isOverdue(r) ? "overdue" : r.due_on === today ? "today" : "open",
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

  const attentionFor = (siteId: number) =>
    runRows
      .filter(
        (r) =>
          r.routine!.location_id === siteId &&
          r.routine!.is_active &&
          !r.completed_at &&
          !r.skipped_at &&
          (r.due_on === today || isOverdue(r)),
      )
      .map(toCard)
      .sort((a, b) => (a.state === b.state ? a.dueOn.localeCompare(b.dueOn) : a.state === "overdue" ? -1 : 1))

  const runEntry = (r: RunRow): WeekEntry => {
    const routine = r.routine!
    const state: WeekEntry["state"] = r.skipped_at
      ? "skipped"
      : r.completed_at
        ? "done"
        : isOverdue(r)
          ? "overdue"
          : r.due_on === today
            ? "today"
            : "open"
    const href =
      routine.routine_type === "check"
        ? state === "skipped" || (!canRun && state !== "done")
          ? null
          : `${BASE}/${r.id}`
        : r.count_id
          ? `/admin/inventory/counts/${r.count_id}`
          : null
    return {
      key: r.id,
      name: routine.name,
      type: routine.routine_type,
      state,
      href,
      responsible:
        state === "done"
          ? r.completed_by_email
          : state === "skipped"
            ? null
            : responsibleFor(r.assignee_id, routine.assignee_role_key),
      note: state === "skipped" ? (r.skip_reason ? `Skipped: ${r.skip_reason}` : null) : null,
    }
  }

  const buildDays = (siteId: number): WeekDay[] => {
    const siteRuns = runRows.filter(
      (r) => r.routine!.location_id === siteId && (r.routine!.is_active || r.completed_at),
    )
    const siteSchedules = scheduleRows.filter((s) => s.location_id === siteId)
    return Array.from({ length: dayCount }, (_, i) => {
      const iso = addDaysIso(rangeStart, i)
      const dayRuns = siteRuns.filter((r) => r.due_on === iso)
      const covered = new Set(dayRuns.map((r) => r.routine!.id))
      const projected: WeekEntry[] =
        iso < today
          ? []
          : siteSchedules
              .filter((s) => !covered.has(s.id) && isScheduledOn(s, iso))
              .map((s) => ({
                key: `${s.id}-${iso}`,
                name: s.name,
                type: s.routine_type,
                state: "scheduled",
                href: null,
                responsible: responsibleFor(s.default_assignee_id, s.assignee_role_key),
                note: null,
              }))
      const entries = [...dayRuns.map(runEntry), ...projected].sort(
        (a, b) => entryRank(a.state) - entryRank(b.state) || a.name.localeCompare(b.name),
      )
      const date = utcDate(iso)
      return {
        iso,
        weekday: date.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" }),
        dayLabel: String(date.getUTCDate()),
        isToday: iso === today,
        entries,
      }
    })
  }

  const title = isMonth
    ? utcDate(monthFirst).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })
    : formatRange(rangeStart, rangeEnd)
  const prevHref = isMonth ? monthHref(shiftMonth(monthKey, -1)) : weekHref(addDaysIso(rangeStart, -7))
  const nextHref = isMonth ? monthHref(shiftMonth(monthKey, 1)) : weekHref(addDaysIso(rangeStart, 7))
  const isCurrent = isMonth ? monthKey === today.slice(0, 7) : rangeStart === weekStartIso(today)
  const unit = isMonth ? "month" : "week"

  return (
    <AdminShell email={email}>
      <InventoryHeader
        title="Calendar"
        description="Scheduled checklists for each site. Anything overdue or due today is pinned at the top until it's done or skipped."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ViewToggle view={view} />
            {canManage ? (
              <Button asChild variant="outline" size="sm">
                <Link href="/admin/inventory/setup#routines">Edit schedules</Link>
              </Button>
            ) : null}
          </div>
        }
      />
      <nav aria-label={isMonth ? "Month" : "Week"} className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1">
          <Button asChild variant="ghost" size="icon" aria-label={`Previous ${unit}`}>
            <Link href={prevHref}>
              <ChevronLeft className="size-4" aria-hidden />
            </Link>
          </Button>
          <h2 className="min-w-44 text-center text-base font-semibold text-foreground">{title}</h2>
          <Button asChild variant="ghost" size="icon" aria-label={`Next ${unit}`}>
            <Link href={nextHref}>
              <ChevronRight className="size-4" aria-hidden />
            </Link>
          </Button>
        </div>
        <div className="flex items-center gap-3">
          <Legend />
          {!isCurrent ? (
            <Button asChild variant="outline" size="sm">
              <Link href={isMonth ? `${BASE}?view=month` : BASE}>This {unit}</Link>
            </Button>
          ) : null}
        </div>
      </nav>
      {sites.length === 0 ? <p className="text-sm text-muted-foreground">No active locations.</p> : null}
      <div className="flex flex-col gap-12">
        {sites.map((site) => {
          const days = buildDays(site.id)
          const attention = attentionFor(site.id)
          const overdueCount = attention.filter((c) => c.state === "overdue").length
          return (
            <section key={site.id} aria-labelledby={`site-${site.id}`} className="flex flex-col gap-5">
              <h2 id={`site-${site.id}`} className="text-lg font-semibold text-foreground">
                {site.name}
              </h2>
              <NeedsAttention siteId={site.id} overdueCount={overdueCount} total={attention.length}>
                {attention.length > 0 ? (
                  <RoutineRunList
                    open={attention}
                    done={[]}
                    canRun={canRun}
                    canDelete={canManage}
                    canAssign={canManage}
                    staff={staff}
                    viewerId={userId}
                    emptyHint=""
                  />
                ) : null}
              </NeedsAttention>
              {isMonth ? (
                <ChecklistMonth
                  siteName={site.name}
                  monthLabel={title}
                  days={days.map(
                    (d): MonthDay => ({
                      ...d,
                      inMonth: d.iso.startsWith(monthKey),
                      weekHref: weekHref(weekStartIso(d.iso)),
                    }),
                  )}
                />
              ) : (
                <ChecklistWeek days={days} siteName={site.name} />
              )}
            </section>
          )
        })}
      </div>
    </AdminShell>
  )
}

function NeedsAttention({
  siteId,
  overdueCount,
  total,
  children,
}: {
  siteId: number
  overdueCount: number
  total: number
  children: React.ReactNode
}) {
  const headingId = `attention-${siteId}`
  if (total === 0) {
    return (
      <p className="rounded-lg border border-dashed border-border px-4 py-3 text-sm text-muted-foreground">
        Nothing overdue or due today.
      </p>
    )
  }
  const summary = [
    overdueCount > 0 ? `${overdueCount} overdue` : null,
    total - overdueCount > 0 ? `${total - overdueCount} due today` : null,
  ]
    .filter(Boolean)
    .join(" · ")
  return (
    <div aria-labelledby={headingId} role="region" className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <AlertTriangle
          className={cn("size-4", overdueCount > 0 ? "text-destructive" : "text-muted-foreground")}
          aria-hidden
        />
        <h3 id={headingId} className="text-sm font-semibold text-foreground">
          Needs attention
        </h3>
        <span className="text-sm text-muted-foreground">{summary}</span>
      </div>
      {children}
    </div>
  )
}

function ViewToggle({ view }: { view: View }) {
  const item = (value: View, label: string, href: string) => (
    <Link
      href={href}
      aria-current={view === value ? "page" : undefined}
      className={cn(
        "rounded-sm px-3 py-1 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        view === value ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
      )}
    >
      {label}
    </Link>
  )
  return (
    <div role="group" aria-label="View" className="flex items-center gap-1 rounded-md bg-muted p-1">
      {item("week", "Week", BASE)}
      {item("month", "Month", `${BASE}?view=month`)}
    </div>
  )
}

function Legend() {
  return (
    <ul className="hidden items-center gap-3 text-xs text-muted-foreground lg:flex" aria-label="Legend">
      <li className="flex items-center gap-1.5">
        <span className="size-3 rounded-sm border border-border bg-background" aria-hidden />
        Due
      </li>
      <li className="flex items-center gap-1.5">
        <span className="size-3 rounded-sm border border-destructive/40 bg-destructive/5" aria-hidden />
        Overdue
      </li>
      <li className="flex items-center gap-1.5">
        <span className="size-3 rounded-sm bg-muted" aria-hidden />
        Done or skipped
      </li>
      <li className="flex items-center gap-1.5">
        <span className="size-3 rounded-sm border border-dashed border-muted-foreground/50" aria-hidden />
        Upcoming
      </li>
    </ul>
  )
}

function weekHref(weekStart: string) {
  return `${BASE}?week=${weekStart}`
}

function monthHref(month: string) {
  return `${BASE}?view=month&month=${month}`
}

function utcDate(iso: string) {
  const [y, m, d] = iso.split("-").map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}

function lastDayOfMonth(month: string) {
  const [y, m] = month.split("-").map(Number)
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
}

function shiftMonth(month: string, delta: number) {
  const [y, m] = month.split("-").map(Number)
  return new Date(Date.UTC(y, m - 1 + delta, 1)).toISOString().slice(0, 7)
}

function daysBetween(startIso: string, endIso: string) {
  return Math.round((utcDate(endIso).getTime() - utcDate(startIso).getTime()) / 86_400_000)
}

function formatRange(startIso: string, endIso: string) {
  const fmt = (iso: string, opts: Intl.DateTimeFormatOptions) =>
    utcDate(iso).toLocaleDateString("en-US", { ...opts, timeZone: "UTC" })
  const sameMonth = startIso.slice(0, 7) === endIso.slice(0, 7)
  const sameYear = startIso.slice(0, 4) === endIso.slice(0, 4)
  const start = fmt(startIso, sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" })
  const end = fmt(endIso, sameMonth ? { day: "numeric", year: "numeric" } : { month: "short", day: "numeric", year: "numeric" })
  return `${start} – ${end}`
}

function entryRank(state: WeekEntry["state"]) {
  return { overdue: 0, today: 1, open: 2, scheduled: 3, done: 4, skipped: 5 }[state]
}
