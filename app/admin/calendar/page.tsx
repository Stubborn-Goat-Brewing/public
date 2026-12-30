import Link from "next/link"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { requireAdmin } from "@/lib/admin/guard"
import { COUNTS_VIEW, FINANCE_VIEW, INVENTORY_VIEW, hasAny } from "@/lib/admin/permissions"
import { AdminShell } from "@/components/admin/admin-shell"
import { Button } from "@/components/ui/button"
import { OpsCalendarView } from "@/components/admin/calendar/ops-calendar-view"
import { CalendarFilters } from "@/components/admin/calendar/calendar-filters"
import { fetchCalendarData } from "@/lib/events/fetch"
import { formatEventTime } from "@/lib/events/types"
import {
  addDaysIso,
  isIsoDate,
  isRunOverdue,
  isScheduledOn,
  staffName,
  todayInBarTz,
  weekStartIso,
  type RoutineSchedule,
  type StaffOption,
} from "@/lib/inventory/routines"
import { SERVICE_SELECT, scheduledDates, type ServiceVisit, type VendorService } from "@/lib/inventory/services"
import {
  daysBetween,
  formatRange,
  hoursOn,
  lastDayOfMonth,
  shiftMonth,
  sortEntries,
  utcDate,
  type ClosedDayRow,
  type OpsDay,
  type OpsEntry,
} from "@/lib/ops/calendar"
import type { HoursRow } from "@/lib/ops/hours"

export const metadata = {
  title: "Operations Calendar | Admin",
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

const BASE = "/admin/calendar"

type RoutineRow = RoutineSchedule & {
  id: string
  name: string
  routine_type: "check" | "count"
  location_id: number
  is_active: boolean
  grace_days: number
  assignee_role_key: string | null
  default_assignee_id: string | null
}

interface RunRow {
  id: string
  due_on: string
  completed_at: string | null
  completed_by_email: string | null
  count_id: string | null
  skipped_at: string | null
  assignee_id: string | null
  routine: RoutineRow | null
}

type ServiceRow = VendorService & { vendor: { name: string } | null }

export default async function OpsCalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; week?: string; month?: string; location?: string }>
}) {
  const { email, supabase, permissions } = await requireAdmin()
  const params = await searchParams
  const canChecklists = hasAny(permissions, COUNTS_VIEW)
  const canRunChecklists = hasAny(permissions, "inventory.count")
  const canServices = hasAny(permissions, [...INVENTORY_VIEW, ...FINANCE_VIEW])
  const canEditEvents = hasAny(permissions, "events.manage")
  const canManageHours = hasAny(permissions, "hours.manage")
  const today = todayInBarTz()

  const isMonth = params.view === "month"
  const monthKey = /^\d{4}-(0[1-9]|1[0-2])$/.test(params.month ?? "") ? params.month! : today.slice(0, 7)
  const monthFirst = `${monthKey}-01`
  const rangeStart = isMonth ? weekStartIso(monthFirst) : weekStartIso(isIsoDate(params.week) ? params.week : today)
  const rangeEnd = isMonth ? addDaysIso(weekStartIso(lastDayOfMonth(monthKey)), 6) : addDaysIso(rangeStart, 6)
  const dayCount = daysBetween(rangeStart, rangeEnd) + 1

  const { data: locationRows } = await supabase.from("locations").select("id, name").eq("is_active", true).order("id")
  const sites = (locationRows ?? []) as { id: number; name: string }[]
  const locationId = sites.find((s) => String(s.id) === params.location)?.id ?? null
  const siteName = new Map(sites.map((s) => [s.id, s.name]))
  const nameOf = (id: number) => siteName.get(id) ?? "Former location"
  const showLocation = locationId === null && sites.length > 1
  const inScope = (id: number) => locationId === null || id === locationId

  const runsUntil = rangeEnd > today ? rangeEnd : today
  const visitWindow = `and(due_on.gte.${rangeStart},due_on.lte.${rangeEnd}),and(due_on.is.null,done_on.gte.${rangeStart},done_on.lte.${rangeEnd})`

  const [events, closures, hoursRes, staffRes, roleRes, runsRes, routinesRes, servicesRes, visitsRes] =
    await Promise.all([
      fetchCalendarData(rangeStart, rangeEnd).then(
        (d) => d.events,
        () => null,
      ),
      supabase
        .from("closed_days")
        .select("id, location_id, starts_on, ends_on, name, notes")
        .lte("starts_on", rangeEnd)
        .gte("ends_on", rangeStart),
      supabase.from("location_hours").select("location_id, weekday, opens_at, closes_at"),
      canChecklists ? supabase.rpc("assignable_staff") : null,
      canChecklists ? supabase.from("staff_roles").select("key, name") : null,
      canChecklists
        ? supabase
            .from("routine_runs")
            .select(
              "id, due_on, completed_at, completed_by_email, count_id, skipped_at, assignee_id, routine:count_routines(id, name, routine_type, frequency, weekday, month_day, location_id, is_active, grace_days, assignee_role_key, default_assignee_id)",
            )
            .gte("due_on", rangeStart)
            .lte("due_on", runsUntil)
            .limit(5000)
        : null,
      canChecklists
        ? supabase
            .from("count_routines")
            .select(
              "id, name, routine_type, frequency, weekday, month_day, location_id, is_active, grace_days, assignee_role_key, default_assignee_id",
            )
            .eq("is_active", true)
        : null,
      canServices ? supabase.from("vendor_services").select(`${SERVICE_SELECT}, vendor:vendors(name)`) : null,
      canServices
        ? supabase.from("vendor_service_visits").select("id, service_id, due_on, status, done_on").or(visitWindow)
        : null,
    ])

  const closureRows = (closures.data ?? []) as ClosedDayRow[]
  const hoursByLocation = new Map<number, HoursRow[]>()
  for (const h of (hoursRes.data ?? []) as (HoursRow & { location_id: number })[]) {
    const list = hoursByLocation.get(h.location_id)
    if (list) list.push(h)
    else hoursByLocation.set(h.location_id, [h])
  }
  const scopedSites = sites.filter((s) => inScope(s.id))
  const entriesByDay = new Map<string, OpsEntry[]>()
  const push = (iso: string, entry: OpsEntry) => {
    if (iso < rangeStart || iso > rangeEnd) return
    const list = entriesByDay.get(iso)
    if (list) list.push(entry)
    else entriesByDay.set(iso, [entry])
  }

  for (const e of events ?? []) {
    push(e.date, {
      key: `event-${e.occurrenceId}`,
      kind: "event",
      name: e.name,
      state: e.isCancelled ? "cancelled" : "scheduled",
      detail: e.isAllDay || !e.startTime ? "All day" : formatEventTime(e.startTime),
      href: canEditEvents ? `/admin/events/${e.id}` : null,
      color: e.color,
      location: null,
      sortKey: `0-${e.startTime || "00:00"}-${e.name}`,
    })
  }

  if (canChecklists) {
    const staffById = new Map(((staffRes?.data ?? []) as StaffOption[]).map((s) => [s.user_id, staffName(s)]))
    const roleByKey = new Map(((roleRes?.data ?? []) as { key: string; name: string }[]).map((r) => [r.key, r.name]))
    const responsible = (assigneeId: string | null, roleKey: string | null) =>
      assigneeId
        ? (staffById.get(assigneeId) ?? "Former staff member")
        : roleKey
          ? (roleByKey.get(roleKey) ?? null)
          : null
    const runs = ((runsRes?.data ?? []) as unknown as RunRow[]).filter((r) => r.routine && inScope(r.routine.location_id))
    const latestDue = new Map<string, string>()
    for (const r of runs) {
      if (r.skipped_at) continue
      const prev = latestDue.get(r.routine!.id)
      if (!prev || prev < r.due_on) latestDue.set(r.routine!.id, r.due_on)
    }
    const covered = new Set<string>()
    for (const r of runs) {
      const routine = r.routine!
      covered.add(`${routine.id}:${r.due_on}`)
      if (!routine.is_active && !r.completed_at) continue
      const state = r.skipped_at
        ? "skipped"
        : r.completed_at
          ? "done"
          : isRunOverdue(r.due_on, routine.grace_days, today, latestDue.get(routine.id))
            ? "overdue"
            : r.due_on === today
              ? "today"
              : "open"
      const href =
        routine.routine_type === "check"
          ? state === "skipped" || (!canRunChecklists && state !== "done")
            ? null
            : `/admin/inventory/checklists/${r.id}`
          : r.count_id
            ? `/admin/inventory/counts/${r.count_id}`
            : null
      push(r.due_on, {
        key: `run-${r.id}`,
        kind: "checklist",
        name: routine.name,
        state,
        detail:
          state === "done"
            ? r.completed_by_email
            : state === "skipped"
              ? null
              : responsible(r.assignee_id, routine.assignee_role_key),
        href,
        color: null,
        location: showLocation ? nameOf(routine.location_id) : null,
        sortKey: `1-${routine.name}`,
      })
    }
    const routines = ((routinesRes?.data ?? []) as RoutineRow[]).filter((r) => inScope(r.location_id))
    for (let i = 0; i < dayCount; i++) {
      const iso = addDaysIso(rangeStart, i)
      if (iso < today) continue
      for (const r of routines) {
        if (covered.has(`${r.id}:${iso}`) || !isScheduledOn(r, iso)) continue
        push(iso, {
          key: `routine-${r.id}-${iso}`,
          kind: "checklist",
          name: r.name,
          state: "scheduled",
          detail: responsible(r.default_assignee_id, r.assignee_role_key),
          href: null,
          color: null,
          location: showLocation ? nameOf(r.location_id) : null,
          sortKey: `1-${r.name}`,
        })
      }
    }
  }

  if (canServices) {
    const services = ((servicesRes?.data ?? []) as unknown as ServiceRow[]).filter((s) => inScope(s.location_id))
    const serviceById = new Map(services.map((s) => [s.id, s]))
    const visits = ((visitsRes?.data ?? []) as Pick<ServiceVisit, "id" | "service_id" | "due_on" | "status" | "done_on">[]).filter(
      (v) => serviceById.has(v.service_id),
    )
    const visitByDue = new Map(visits.filter((v) => v.due_on).map((v) => [`${v.service_id}:${v.due_on}`, v]))
    const serviceEntry = (s: ServiceRow, key: string, state: OpsEntry["state"]): OpsEntry => ({
      key,
      kind: "service",
      name: s.name,
      state,
      detail: s.vendor?.name ?? null,
      href: `/admin/inventory/vendors/${s.vendor_id}#services`,
      color: null,
      location: showLocation ? nameOf(s.location_id) : null,
      sortKey: `2-${s.name}`,
    })
    for (const s of services) {
      if (!s.is_active) continue
      for (const due of scheduledDates(s, rangeStart, rangeEnd)) {
        const visit = visitByDue.get(`${s.id}:${due}`)
        const state = visit
          ? visit.status === "done"
            ? "done"
            : "skipped"
          : due < today
            ? "overdue"
            : due === today
              ? "today"
              : "scheduled"
        push(due, serviceEntry(s, `service-${s.id}-${due}`, state))
      }
    }
    for (const v of visits) {
      const s = serviceById.get(v.service_id)!
      if (v.due_on && s.is_active && scheduledDates(s, v.due_on, v.due_on).length) continue
      const day = v.due_on ?? v.done_on
      if (day) push(day, serviceEntry(s, `visit-${v.id}`, v.status === "done" ? "done" : "skipped"))
    }
  }

  const days: OpsDay[] = Array.from({ length: dayCount }, (_, i) => {
    const iso = addDaysIso(rangeStart, i)
    const date = utcDate(iso)
    const hours = hoursOn(iso, scopedSites, hoursByLocation, closureRows, showLocation)
    return {
      iso,
      weekday: date.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" }),
      dayLabel: String(date.getUTCDate()),
      isToday: iso === today,
      inMonth: !isMonth || iso.startsWith(monthKey),
      weekHref: buildHref({ week: weekStartIso(iso), location: locationId }),
      hours,
      allClosed: hours.length > 0 && hours.every((h) => h.kind !== "open"),
      entries: sortEntries(entriesByDay.get(iso) ?? []),
    }
  })

  const title = isMonth
    ? utcDate(monthFirst).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })
    : formatRange(rangeStart, rangeEnd)
  const unit = isMonth ? "month" : "week"
  const prevHref = isMonth
    ? buildHref({ month: shiftMonth(monthKey, -1), location: locationId })
    : buildHref({ week: addDaysIso(rangeStart, -7), location: locationId })
  const nextHref = isMonth
    ? buildHref({ month: shiftMonth(monthKey, 1), location: locationId })
    : buildHref({ week: addDaysIso(rangeStart, 7), location: locationId })
  const isCurrent = isMonth ? monthKey === today.slice(0, 7) : rangeStart === weekStartIso(today)
  const scopeLabel = locationId === null ? "All locations" : nameOf(locationId)

  const layers = [
    "operating hours",
    "events",
    canChecklists ? "checklists" : null,
    canServices ? "vendor service visits" : null,
    "closed days",
  ].filter(Boolean)

  return (
    <AdminShell email={email}>
      <div className="mb-6 flex flex-col gap-1">
        <h1 className="text-balance text-2xl font-semibold text-foreground">Operations Calendar</h1>
        <p className="text-pretty text-sm leading-relaxed text-muted-foreground">
          Everything happening at each location in one place: {layers.join(", ")}.
        </p>
      </div>

      {events === null ? (
        <p role="alert" className="mb-4 rounded-md border border-destructive/40 bg-destructive/10 px-4 py-2 text-sm text-destructive">
          Events couldn&apos;t be loaded right now. Everything else is up to date.
        </p>
      ) : null}

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <CalendarFilters
          view={isMonth ? "month" : "week"}
          locationId={locationId}
          locations={sites}
          weekHref={buildHref({ week: weekStartIso(isMonth ? monthFirst : rangeStart), location: locationId })}
          monthHref={buildHref({ month: (isMonth ? monthKey : rangeStart.slice(0, 7)), location: locationId })}
          locationHref={(id) =>
            buildHref(isMonth ? { month: monthKey, location: id } : { week: rangeStart, location: id })
          }
        />
      </div>

      <nav aria-label={isMonth ? "Month" : "Week"} className="mb-4 flex flex-wrap items-center justify-between gap-3">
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
        {!isCurrent ? (
          <Button asChild variant="outline" size="sm">
            <Link href={buildHref(isMonth ? { month: today.slice(0, 7), location: locationId } : { location: locationId })}>
              This {unit}
            </Link>
          </Button>
        ) : null}
      </nav>

      <OpsCalendarView view={isMonth ? "month" : "week"} days={days} label={`${scopeLabel}, ${title}`} />

      {canManageHours ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Hours and closed days are managed in{" "}
          <Link href="/admin/settings/hours" className="font-medium text-foreground underline-offset-4 hover:underline">
            Settings &rsaquo; Hours &amp; Closures
          </Link>
          .
        </p>
      ) : null}
    </AdminShell>
  )
}

function buildHref({ week, month, location }: { week?: string; month?: string; location: number | null }) {
  const qs = new URLSearchParams()
  if (month) {
    qs.set("view", "month")
    qs.set("month", month)
  } else if (week) {
    qs.set("week", week)
  }
  if (location !== null) qs.set("location", String(location))
  const query = qs.toString()
  return query ? `${BASE}?${query}` : BASE
}
