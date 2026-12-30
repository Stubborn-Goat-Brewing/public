import { formatSpan, type HoursRow } from "@/lib/ops/hours"

export type OpsKind = "event" | "checklist" | "service"

export type OpsState = "done" | "overdue" | "today" | "open" | "skipped" | "scheduled" | "cancelled"

export interface OpsEntry {
  key: string
  kind: OpsKind
  name: string
  state: OpsState
  /** Short secondary text, e.g. a time, vendor, or who is responsible. */
  detail: string | null
  href: string | null
  /** Event type color for events. */
  color: string | null
  /** Location name when the calendar shows every location. */
  location: string | null
  sortKey: string
}

/** One location's status for a day: open with hours, closed for the weekday, or a named closure. */
export interface DayHours {
  key: string
  kind: "open" | "closed" | "closure"
  /** Hours span, "Closed", or the closure name. */
  label: string
  /** Location name when the calendar shows every location; null for a single location or company-wide closure. */
  location: string | null
}

export interface OpsDay {
  iso: string
  weekday: string
  dayLabel: string
  isToday: boolean
  inMonth: boolean
  weekHref: string
  hours: DayHours[]
  /** Every location shown is closed (closure or regular day off). */
  allClosed: boolean
  entries: OpsEntry[]
}

export interface ClosedDayRow {
  id: string
  location_id: number | null
  starts_on: string
  ends_on: string
  name: string
  notes: string | null
}

export const OPS_KIND_LABELS: Record<OpsKind, string> = {
  event: "Event",
  checklist: "Checklist",
  service: "Service visit",
}

export const OPS_STATE_LABELS: Record<OpsState, string> = {
  done: "Done",
  overdue: "Overdue",
  today: "Due today",
  open: "Open",
  skipped: "Skipped",
  scheduled: "Scheduled",
  cancelled: "Cancelled",
}

const STATE_RANK: Record<OpsState, number> = {
  overdue: 0,
  today: 1,
  open: 2,
  scheduled: 3,
  done: 4,
  skipped: 5,
  cancelled: 6,
}

export function sortEntries(entries: OpsEntry[]): OpsEntry[] {
  return [...entries].sort(
    (a, b) => STATE_RANK[a.state] - STATE_RANK[b.state] || a.sortKey.localeCompare(b.sortKey),
  )
}

export function utcDate(iso: string) {
  const [y, m, d] = iso.split("-").map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}

export function lastDayOfMonth(month: string) {
  const [y, m] = month.split("-").map(Number)
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
}

export function shiftMonth(month: string, delta: number) {
  const [y, m] = month.split("-").map(Number)
  return new Date(Date.UTC(y, m - 1 + delta, 1)).toISOString().slice(0, 7)
}

export function daysBetween(startIso: string, endIso: string) {
  return Math.round((utcDate(endIso).getTime() - utcDate(startIso).getTime()) / 86_400_000)
}

export function formatRange(startIso: string, endIso: string) {
  const fmt = (iso: string, opts: Intl.DateTimeFormatOptions) =>
    utcDate(iso).toLocaleDateString("en-US", { ...opts, timeZone: "UTC" })
  const sameMonth = startIso.slice(0, 7) === endIso.slice(0, 7)
  const sameYear = startIso.slice(0, 4) === endIso.slice(0, 4)
  const start = fmt(startIso, sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" })
  const end = fmt(endIso, sameMonth ? { day: "numeric", year: "numeric" } : { month: "short", day: "numeric", year: "numeric" })
  return `${start} – ${end}`
}

export function formatShortDate(iso: string) {
  return utcDate(iso).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" })
}

/** Human-readable span for a closure, e.g. "Wed, Dec 24" or "Wed, Dec 24 – Fri, Dec 26". */
export function formatClosureSpan(startsOn: string, endsOn: string) {
  return startsOn === endsOn ? formatShortDate(startsOn) : `${formatShortDate(startsOn)} – ${formatShortDate(endsOn)}`
}

/**
 * What each in-scope location is doing on `iso`: a holiday/closure, its regular hours, or closed for the weekday.
 * Locations with no hours configured are left out unless a closure applies to them.
 */
export function hoursOn(
  iso: string,
  sites: { id: number; name: string }[],
  hoursByLocation: Map<number, HoursRow[]>,
  closures: ClosedDayRow[],
  labelLocations: boolean,
): DayHours[] {
  const covering = closures.filter((r) => r.starts_on <= iso && r.ends_on >= iso)
  const everywhere = covering.filter((r) => r.location_id === null)
  if (everywhere.length) {
    return everywhere.map((r) => ({ key: r.id, kind: "closure", label: r.name, location: null }))
  }
  const weekday = utcDate(iso).getUTCDay()
  const out: DayHours[] = []
  for (const site of sites) {
    const location = labelLocations ? site.name : null
    const closure = covering.find((r) => r.location_id === site.id)
    if (closure) {
      out.push({ key: `${closure.id}-${site.id}`, kind: "closure", label: closure.name, location })
      continue
    }
    const rows = hoursByLocation.get(site.id)
    if (!rows?.length) continue
    const row = rows.find((r) => r.weekday === weekday)
    out.push(
      row
        ? { key: `hours-${site.id}`, kind: "open", label: formatSpan(row.opens_at, row.closes_at), location }
        : { key: `hours-${site.id}`, kind: "closed", label: "Closed", location },
    )
  }
  return out
}
