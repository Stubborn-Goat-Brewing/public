export interface HoursRow {
  weekday: number
  opens_at: string
  closes_at: string
}

/** Monday-first display order; values are Postgres-style weekdays (0 = Sunday). */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const

export const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const
export const WEEKDAY_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const

export function toHHMM(time: string) {
  return time.slice(0, 5)
}

export function formatTime(time: string) {
  const [h, m] = toHHMM(time).split(":").map(Number)
  if (h === 0 && m === 0) return "Midnight"
  if (h === 12 && m === 0) return "Noon"
  const suffix = h < 12 ? "AM" : "PM"
  const hour = h % 12 === 0 ? 12 : h % 12
  return m ? `${hour}:${String(m).padStart(2, "0")} ${suffix}` : `${hour} ${suffix}`
}

export function formatSpan(opens: string, closes: string) {
  return `${formatTime(opens)}–${formatTime(closes)}`
}

/** Groups consecutive days with identical hours, e.g. "Mon–Thu 3 PM–10 PM". */
export function summarizeHours(rows: HoursRow[]): { days: string; hours: string }[] {
  const byDay = new Map(rows.map((r) => [r.weekday, r]))
  const groups: { start: number; end: number; key: string; hours: string }[] = []
  for (const day of WEEK_ORDER) {
    const row = byDay.get(day)
    const key = row ? `${toHHMM(row.opens_at)}-${toHHMM(row.closes_at)}` : "closed"
    const hours = row ? formatSpan(row.opens_at, row.closes_at) : "Closed"
    const last = groups.at(-1)
    if (last && last.key === key) last.end = day
    else groups.push({ start: day, end: day, key, hours })
  }
  return groups.map((g) => ({
    days: g.start === g.end ? WEEKDAY_SHORT[g.start] : `${WEEKDAY_SHORT[g.start]}–${WEEKDAY_SHORT[g.end]}`,
    hours: g.hours,
  }))
}
