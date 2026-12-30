export const SERVICE_FREQUENCIES = [
  "weekly",
  "every_2_weeks",
  "monthly",
  "every_2_months",
  "quarterly",
  "every_6_months",
  "yearly",
  "as_needed",
] as const;
export type ServiceFrequency = (typeof SERVICE_FREQUENCIES)[number];

export const SERVICE_FREQUENCY_LABELS: Record<ServiceFrequency, string> = {
  weekly: "Every week",
  every_2_weeks: "Every 2 weeks",
  monthly: "Every month",
  every_2_months: "Every 2 months",
  quarterly: "Every 3 months",
  every_6_months: "Every 6 months",
  yearly: "Every year",
  as_needed: "As needed",
};

const STEP: Record<
  Exclude<ServiceFrequency, "as_needed">,
  { days?: number; months?: number }
> = {
  weekly: { days: 7 },
  every_2_weeks: { days: 14 },
  monthly: { months: 1 },
  every_2_months: { months: 2 },
  quarterly: { months: 3 },
  every_6_months: { months: 6 },
  yearly: { months: 12 },
};

/** How far back unlogged visits still show as needing an update. */
export const OPEN_VISIT_LOOKBACK_DAYS = 120;

export interface ServiceSchedule {
  frequency: ServiceFrequency;
  starts_on: string | null;
  ends_on: string | null;
}

export interface VendorService extends ServiceSchedule {
  id: string;
  vendor_id: string;
  location_id: number;
  name: string;
  cost: number | null;
  notes: string | null;
  is_active: boolean;
}

export interface ServiceVisit {
  id: string;
  service_id: string;
  due_on: string | null;
  status: "done" | "skipped";
  done_on: string | null;
  notes: string | null;
  recorded_by: string | null;
  created_at: string;
}

export const SERVICE_SELECT =
  "id, vendor_id, location_id, name, frequency, starts_on, ends_on, cost, notes, is_active";
export const VISIT_SELECT =
  "id, service_id, due_on, status, done_on, notes, recorded_by, created_at";

const toUtc = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
};
const fromUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const DAY = 86_400_000;

export function addDays(iso: string, days: number): string {
  return fromUtc(toUtc(iso) + days * DAY);
}

/** The nth scheduled date; monthly steps keep the start day, clamped to short months. */
function occurrence(
  start: string,
  step: { days?: number; months?: number },
  n: number,
): string {
  if (step.days) return addDays(start, step.days * n);
  const [y, m, d] = start.split("-").map(Number);
  const total = m - 1 + step.months! * n;
  const year = y + Math.floor(total / 12);
  const month = total % 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return fromUtc(Date.UTC(year, month, Math.min(d, lastDay)));
}

/** Scheduled dates between `from` and `to` (inclusive), respecting the contract start and end. */
export function scheduledDates(
  s: ServiceSchedule,
  from: string,
  to: string,
  limit = 500,
): string[] {
  if (s.frequency === "as_needed" || !s.starts_on) return [];
  const step = STEP[s.frequency];
  const end = s.ends_on && s.ends_on < to ? s.ends_on : to;
  if (end < s.starts_on || end < from) return [];

  let n = 0;
  if (from > s.starts_on) {
    const elapsed = (toUtc(from) - toUtc(s.starts_on)) / DAY;
    n = step.days
      ? Math.floor(elapsed / step.days)
      : Math.max(0, Math.floor(elapsed / 31 / step.months!) - 1);
  }
  const dates: string[] = [];
  for (
    let date = occurrence(s.starts_on, step, n);
    date <= end && dates.length < limit;
    date = occurrence(s.starts_on, step, ++n)
  ) {
    if (date >= from) dates.push(date);
  }
  return dates;
}

/** Today's date (YYYY-MM-DD) in the given IANA timezone. */
export function todayIn(timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export interface ServiceStatus {
  /** Scheduled dates on or before today with nothing logged, oldest first. */
  open: string[];
  /** Next scheduled date after today, or null when none remain. */
  next: string | null;
}

export function serviceStatus(
  s: ServiceSchedule & { is_active: boolean },
  visits: ServiceVisit[],
  today: string,
): ServiceStatus {
  if (!s.is_active) return { open: [], next: null };
  const logged = new Set(visits.map((v) => v.due_on).filter(Boolean));
  const open = scheduledDates(
    s,
    addDays(today, -OPEN_VISIT_LOOKBACK_DAYS),
    today,
  ).filter((d) => !logged.has(d));
  const next =
    scheduledDates(s, addDays(today, 1), addDays(today, 800), 1)[0] ?? null;
  return { open, next };
}
