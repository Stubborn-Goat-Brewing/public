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

export interface Closure {
  id: string
  name: string
  location: string | null
}

export interface OpsDay {
  iso: string
  weekday: string
  dayLabel: string
  isToday: boolean
  inMonth: boolean
  weekHref: string
  closures: Closure[]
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

/** Closures covering `iso` that apply to the location filter (null = every location). */
export function closuresOn(rows: ClosedDayRow[], iso: string, locationId: number | null, locationName: (id: number) => string) {
  return rows
    .filter(
      (r) =>
        r.starts_on <= iso &&
        r.ends_on >= iso &&
        (locationId === null || r.location_id === null || r.location_id === locationId),
    )
    .map(
      (r): Closure => ({
        id: r.id,
        name: r.name,
        location: r.location_id === null ? null : locationName(r.location_id),
      }),
    )
}
