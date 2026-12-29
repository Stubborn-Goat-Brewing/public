import Link from "next/link"
import { cn } from "@/lib/utils"
import type { WeekDay, WeekEntry, WeekEntryState } from "@/components/admin/inventory/checklist-week"

export interface MonthDay extends WeekDay {
  inMonth: boolean
  weekHref: string
}

const MAX_PER_CELL = 3
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]

const STATE_LABEL: Record<WeekEntryState, string> = {
  done: "Done",
  overdue: "Overdue",
  today: "Due today",
  open: "Open",
  skipped: "Skipped",
  scheduled: "Scheduled",
}

export function ChecklistMonth({ days, siteName, monthLabel }: { days: MonthDay[]; siteName: string; monthLabel: string }) {
  const agenda = days.filter((d) => d.inMonth && d.entries.length > 0)
  return (
    <>
      <div className="hidden overflow-hidden rounded-lg border border-border bg-card md:block">
        <div className="grid grid-cols-7 border-b border-border bg-muted/40" aria-hidden>
          {WEEKDAYS.map((w) => (
            <span key={w} className="px-2 py-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {w}
            </span>
          ))}
        </div>
        <ol aria-label={`${siteName} checklists in ${monthLabel}`} className="grid grid-cols-7">
          {days.map((day) => (
            <MonthCell key={day.iso} day={day} />
          ))}
        </ol>
      </div>

      <ol aria-label={`${siteName} checklists in ${monthLabel}`} className="flex flex-col gap-3 md:hidden">
        {agenda.length === 0 ? (
          <li className="rounded-lg border border-border bg-card px-3 py-2 text-sm text-muted-foreground">
            No checklists fall in this month.
          </li>
        ) : (
          agenda.map((day) => (
            <li key={day.iso} className="flex flex-col gap-1.5 rounded-lg border border-border bg-card p-3">
              <Link
                href={day.weekHref}
                className={cn(
                  "text-sm font-semibold hover:underline",
                  day.isToday ? "text-primary" : "text-foreground",
                )}
              >
                {day.weekday} {day.dayLabel}
                {day.isToday ? " · Today" : ""}
              </Link>
              <ul className="flex flex-col gap-1">
                {day.entries.map((entry) => (
                  <li key={entry.key}>
                    <EntryChip entry={entry} />
                  </li>
                ))}
              </ul>
            </li>
          ))
        )}
      </ol>
    </>
  )
}

function MonthCell({ day }: { day: MonthDay }) {
  const shown = day.entries.slice(0, MAX_PER_CELL)
  const hidden = day.entries.length - shown.length
  const overdue = day.entries.filter((e) => e.state === "overdue").length
  return (
    <li
      aria-current={day.isToday ? "date" : undefined}
      aria-label={`${day.weekday} ${day.dayLabel}${day.entries.length ? `, ${day.entries.length} checklists` : ""}${overdue ? `, ${overdue} overdue` : ""}`}
      className={cn(
        "flex min-h-28 flex-col gap-1 border-b border-r border-border p-1.5 [&:nth-child(7n)]:border-r-0",
        !day.inMonth && "bg-muted/30",
        day.isToday && "bg-accent/40",
      )}
    >
      <div className="flex items-center justify-between px-0.5">
        <span
          className={cn(
            "flex size-6 items-center justify-center rounded-full text-xs font-semibold tabular-nums",
            day.isToday ? "bg-primary text-primary-foreground" : day.inMonth ? "text-foreground" : "text-muted-foreground",
          )}
        >
          {day.dayLabel}
        </span>
        {overdue > 0 ? (
          <span className="text-xs font-medium text-destructive" aria-hidden>
            {overdue} late
          </span>
        ) : null}
      </div>
      {shown.length > 0 ? (
        <ul className="flex flex-col gap-0.5">
          {shown.map((entry) => (
            <li key={entry.key}>
              <EntryChip entry={entry} compact />
            </li>
          ))}
        </ul>
      ) : null}
      {hidden > 0 ? (
        <Link
          href={day.weekHref}
          className="rounded-sm px-1 text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          +{hidden} more
        </Link>
      ) : null}
    </li>
  )
}

function EntryChip({ entry, compact = false }: { entry: WeekEntry; compact?: boolean }) {
  const label = `${entry.name}, ${STATE_LABEL[entry.state]}${entry.type === "count" ? ", count" : ", quick check"}${entry.responsible ? `, ${entry.responsible}` : ""}`
  const className = cn(
    "flex items-center gap-1.5 rounded-sm border px-1.5 py-0.5 text-xs leading-snug",
    entry.state === "scheduled"
      ? "border-dashed border-border text-muted-foreground"
      : entry.state === "overdue"
        ? "border-destructive/40 bg-destructive/5 text-foreground"
        : entry.state === "done" || entry.state === "skipped"
          ? "border-transparent bg-muted/60 text-muted-foreground"
          : "border-border bg-background text-foreground",
  )
  const body = (
    <>
      <span
        className={cn(
          "size-1.5 shrink-0 rounded-full",
          entry.state === "overdue"
            ? "bg-destructive"
            : entry.state === "today"
              ? "bg-primary"
              : entry.state === "done"
                ? "bg-primary/50"
                : "bg-muted-foreground/50",
        )}
        aria-hidden
      />
      <span className={cn("min-w-0 truncate", entry.state === "skipped" && "line-through")}>{entry.name}</span>
      {!compact ? <span className="ml-auto shrink-0 text-muted-foreground">{STATE_LABEL[entry.state]}</span> : null}
    </>
  )
  return entry.href ? (
    <Link
      href={entry.href}
      aria-label={label}
      title={label}
      className={cn(className, "transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}
    >
      {body}
    </Link>
  ) : (
    <div aria-label={label} title={label} role="note" className={className}>
      {body}
    </div>
  )
}
