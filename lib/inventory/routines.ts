export const ROUTINE_TYPES = ["check", "count"] as const
export type RoutineType = (typeof ROUTINE_TYPES)[number]
export const ROUTINE_TYPE_LABELS: Record<RoutineType, string> = {
  check: "Quick check (OK / low / out)",
  count: "Count (quantities)",
}

export type AssignMode = "none" | "person" | "role"

export interface RoleOption {
  key: string
  name: string
}

export function addDaysIso(iso: string, days: number) {
  const [y, m, d] = iso.split("-").map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

/** The Monday on or before `iso`. */
export function weekStartIso(iso: string) {
  const [y, m, d] = iso.split("-").map(Number)
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return addDaysIso(iso, -((dow + 6) % 7))
}

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [y, m, d] = value.split("-").map(Number)
  const date = new Date(Date.UTC(y, m - 1, d))
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
}

/** Whether a schedule falls on the given date. */
export function isScheduledOn(r: RoutineSchedule, iso: string) {
  const [y, m, d] = iso.split("-").map(Number)
  const day = new Date(Date.UTC(y, m - 1, d))
  return (
    r.frequency === "daily" ||
    (r.frequency === "weekly" && day.getUTCDay() === (r.weekday ?? 1)) ||
    (r.frequency === "monthly" && day.getUTCDate() === (r.month_day ?? 1))
  )
}

/** Overdue once the grace window has passed, or once a newer run of the same schedule exists. */
export function isRunOverdue(dueOn: string, graceDays: number, today: string, latestDue?: string) {
  return addDaysIso(dueOn, graceDays) < today || (latestDue !== undefined && dueOn < latestDue)
}

export const CHECK_STATUSES = ["ok", "low", "out", "issue"] as const
export type CheckStatus = (typeof CHECK_STATUSES)[number]
export const CHECK_STATUS_LABELS: Record<CheckStatus, string> = { ok: "OK", low: "Low", out: "Out", issue: "Issue" }

/** Matches Postgres `extract(dow)`: 0 = Sunday. */
export const WEEKDAY_LABELS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const

export interface RoutineSchedule {
  frequency: "daily" | "weekly" | "monthly"
  weekday: number | null
  month_day: number | null
}

export function describeSchedule(r: RoutineSchedule) {
  if (r.frequency === "daily") return "Every day"
  if (r.frequency === "weekly") return `Every ${WEEKDAY_LABELS[r.weekday ?? 1]}`
  const d = r.month_day ?? 1
  const suffix = d % 10 === 1 && d !== 11 ? "st" : d % 10 === 2 && d !== 12 ? "nd" : d % 10 === 3 && d !== 13 ? "rd" : "th"
  return `Monthly on the ${d}${suffix}`
}

export interface StaffOption {
  user_id: string
  display_name: string | null
  email: string
}

export function staffName(s: Pick<StaffOption, "display_name" | "email">) {
  return s.display_name?.trim() || s.email
}

/** The next `count` dates (YYYY-MM-DD, starting at `fromIso`) this routine is due, within a year. */
export function upcomingDueDates(r: RoutineSchedule, fromIso: string, count: number) {
  const [y, m, d] = fromIso.split("-").map(Number)
  const day = new Date(Date.UTC(y, m - 1, d))
  const out: string[] = []
  for (let i = 0; i <= 366 && out.length < count; i++) {
    const matches =
      r.frequency === "daily" ||
      (r.frequency === "weekly" && day.getUTCDay() === (r.weekday ?? 1)) ||
      (r.frequency === "monthly" && day.getUTCDate() === (r.month_day ?? 1))
    if (matches) out.push(day.toISOString().slice(0, 10))
    day.setUTCDate(day.getUTCDate() + 1)
  }
  return out
}

/** Today's date in the bar's time zone, as YYYY-MM-DD. */
export function todayInBarTz(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(now)
}

export function formatDueDate(iso: string) {
  const [y, m, d] = iso.split("-").map(Number)
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  })
}
