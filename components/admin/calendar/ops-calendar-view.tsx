import Link from "next/link"
import { Ban, CalendarDays, ClipboardCheck, Wrench, type LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { OPS_KIND_LABELS, OPS_STATE_LABELS, type OpsDay, type OpsEntry, type OpsKind } from "@/lib/ops/calendar"

const KIND_ICON: Record<OpsKind, LucideIcon> = {
  event: CalendarDays,
  checklist: ClipboardCheck,
  service: Wrench,
}

const STATE_STYLE: Record<OpsEntry["state"], string> = {
  overdue: "border-destructive/40 bg-destructive/10 text-destructive",
  today: "border-primary/40 bg-primary/10 text-foreground",
  open: "border-border bg-card text-foreground",
  scheduled: "border-border bg-card text-foreground",
  done: "border-transparent bg-muted text-muted-foreground",
  skipped: "border-transparent bg-muted text-muted-foreground line-through",
  cancelled: "border-transparent bg-muted text-muted-foreground line-through",
}

/** States worth calling out in text; the rest read fine from the chip styling alone. */
const SHOW_STATE = new Set<OpsEntry["state"]>(["overdue", "today", "done", "skipped", "cancelled"])
const MONTH_LIMIT = 3

function Entry({ entry, compact }: { entry: OpsEntry; compact?: boolean }) {
  const Icon = KIND_ICON[entry.kind]
  const meta = [entry.detail, entry.location].filter(Boolean).join(" · ")
  const body = (
    <>
      <span className="flex items-center gap-1.5">
        {entry.kind === "event" && entry.color ? (
          <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: entry.color }} />
        ) : (
          <Icon aria-hidden className="size-3.5 shrink-0" />
        )}
        <span className="sr-only">{OPS_KIND_LABELS[entry.kind]}:</span>
        <span className="truncate font-medium">{entry.name}</span>
      </span>
      {!compact && (meta || SHOW_STATE.has(entry.state)) ? (
        <span className="truncate text-xs opacity-80">
          {SHOW_STATE.has(entry.state) ? OPS_STATE_LABELS[entry.state] : null}
          {SHOW_STATE.has(entry.state) && meta ? " · " : null}
          {meta}
        </span>
      ) : compact && SHOW_STATE.has(entry.state) ? (
        <span className="sr-only">{OPS_STATE_LABELS[entry.state]}</span>
      ) : null}
    </>
  )
  const className = cn(
    "flex min-w-0 flex-col gap-0.5 rounded-md border px-2 py-1 text-xs leading-snug",
    STATE_STYLE[entry.state],
    entry.href && "transition-colors hover:border-primary/60",
  )
  return entry.href ? (
    <Link href={entry.href} className={className} title={entry.name}>
      {body}
    </Link>
  ) : (
    <div className={className} title={entry.name}>
      {body}
    </div>
  )
}

function Closures({ day }: { day: OpsDay }) {
  if (!day.closures.length) return null
  return (
    <ul className="flex flex-col gap-1">
      {day.closures.map((c) => (
        <li
          key={c.id}
          className="flex items-center gap-1.5 rounded-md bg-foreground px-2 py-1 text-xs font-medium text-background"
        >
          <Ban aria-hidden className="size-3.5 shrink-0" />
          <span className="truncate">
            Closed: {c.name}
            {c.location ? ` (${c.location})` : null}
          </span>
        </li>
      ))}
    </ul>
  )
}

function dayLabel(day: OpsDay) {
  const date = new Date(`${day.iso}T00:00:00Z`).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  })
  return day.isToday ? `${date} (today)` : date
}

export function OpsCalendarView({ view, days, label }: { view: "week" | "month"; days: OpsDay[]; label: string }) {
  if (view === "week") {
    return (
      <ol aria-label={label} className="grid grid-cols-1 overflow-hidden rounded-lg border border-border bg-card md:grid-cols-7">
        {days.map((day) => (
          <li
            key={day.iso}
            aria-label={dayLabel(day)}
            className={cn(
              "flex min-h-40 min-w-0 flex-col gap-2 border-b border-border p-2 last:border-b-0 md:border-b-0 md:border-r md:last:border-r-0",
              day.closures.length > 0 && "bg-muted/60",
            )}
          >
            <div className="flex items-baseline gap-1.5">
              <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{day.weekday}</span>
              <span
                className={cn(
                  "flex size-7 items-center justify-center rounded-full text-sm font-semibold",
                  day.isToday ? "bg-primary text-primary-foreground" : "text-foreground",
                )}
              >
                {day.dayLabel}
              </span>
            </div>
            <Closures day={day} />
            {day.entries.length ? (
              <ul className="flex flex-col gap-1">
                {day.entries.map((e) => (
                  <li key={e.key}>
                    <Entry entry={e} />
                  </li>
                ))}
              </ul>
            ) : day.closures.length ? null : (
              <p className="text-xs text-muted-foreground">Nothing scheduled</p>
            )}
          </li>
        ))}
      </ol>
    )
  }

  const weekdays = days.slice(0, 7).map((d) => d.weekday)
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-card">
      <div aria-hidden className="hidden grid-cols-7 border-b border-border bg-muted md:grid">
        {weekdays.map((w) => (
          <div key={w} className="px-2 py-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {w}
          </div>
        ))}
      </div>
      <ol aria-label={label} className="grid grid-cols-1 md:grid-cols-7">
        {days.map((day) => {
          const hidden = day.entries.length - MONTH_LIMIT
          const isEmpty = !day.entries.length && !day.closures.length
          return (
            <li
              key={day.iso}
              aria-label={dayLabel(day)}
              className={cn(
                "flex min-w-0 flex-col gap-1 border-b border-border p-1.5 md:min-h-32 md:border-r md:[&:nth-child(7n)]:border-r-0",
                !day.inMonth && "bg-muted/40",
                day.closures.length > 0 && "bg-muted/60",
                isEmpty && "hidden md:flex",
              )}
            >
              <Link
                href={day.weekHref}
                className={cn(
                  "flex items-center gap-1.5 self-start rounded-full text-sm font-semibold hover:underline",
                  day.isToday ? "bg-primary px-2 text-primary-foreground" : day.inMonth ? "text-foreground" : "text-muted-foreground",
                )}
              >
                <span className="md:hidden">{day.weekday}</span>
                {day.dayLabel}
                <span className="sr-only">, open week</span>
              </Link>
              <Closures day={day} />
              <ul className="flex flex-col gap-1">
                {day.entries.slice(0, MONTH_LIMIT).map((e) => (
                  <li key={e.key}>
                    <Entry entry={e} compact />
                  </li>
                ))}
              </ul>
              {hidden > 0 ? (
                <Link href={day.weekHref} className="px-1 text-xs font-medium text-muted-foreground hover:text-foreground">
                  +{hidden} more
                </Link>
              ) : null}
            </li>
          )
        })}
      </ol>
    </div>
  )
}
