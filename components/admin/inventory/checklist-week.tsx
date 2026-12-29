import Link from "next/link"
import { CalendarClock, CheckCircle2, ClipboardCheck, ListChecks } from "lucide-react"
import { cn } from "@/lib/utils"

export type WeekEntryState = "done" | "overdue" | "today" | "open" | "skipped" | "scheduled"

export interface WeekEntry {
  key: string
  name: string
  type: "check" | "count"
  state: WeekEntryState
  href: string | null
  responsible: string | null
  note: string | null
}

export interface WeekDay {
  iso: string
  weekday: string
  dayLabel: string
  isToday: boolean
  entries: WeekEntry[]
}

const STATE_LABEL: Record<WeekEntryState, string> = {
  done: "Done",
  overdue: "Overdue",
  today: "Due today",
  open: "Open",
  skipped: "Skipped",
  scheduled: "Scheduled",
}

export function ChecklistWeek({ days, siteName }: { days: WeekDay[]; siteName: string }) {
  const total = days.reduce((n, d) => n + d.entries.length, 0)
  return (
    <ol
      aria-label={`${siteName} checklists this week`}
      className="grid grid-cols-1 overflow-hidden rounded-lg border border-border bg-card md:grid-cols-7"
    >
      {days.map((day) => (
        <li
          key={day.iso}
          aria-current={day.isToday ? "date" : undefined}
          className={cn(
            "flex min-h-0 flex-col border-b border-border last:border-b-0 md:min-h-56 md:border-b-0 md:border-r md:last:border-r-0",
            day.isToday && "bg-accent/40",
          )}
        >
          <div className="flex items-baseline justify-between gap-2 px-3 pb-2 pt-3">
            <span
              className={cn(
                "text-xs font-medium uppercase tracking-wide",
                day.isToday ? "text-primary" : "text-muted-foreground",
              )}
            >
              {day.weekday}
            </span>
            <span
              className={cn(
                "flex size-7 items-center justify-center rounded-full text-sm font-semibold tabular-nums",
                day.isToday ? "bg-primary text-primary-foreground" : "text-foreground",
              )}
            >
              {day.dayLabel}
            </span>
          </div>
          {day.entries.length === 0 ? (
            <p className="px-3 pb-3 text-xs text-muted-foreground md:sr-only">Nothing scheduled</p>
          ) : (
            <ul className="flex flex-col gap-1.5 px-2 pb-3">
              {day.entries.map((entry) => (
                <li key={entry.key}>
                  <EntryBlock entry={entry} />
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
      {total === 0 ? (
        <li className="col-span-full border-t border-border px-3 py-2 text-sm text-muted-foreground">
          No checklists fall in this week.
        </li>
      ) : null}
    </ol>
  )
}

function EntryBlock({ entry }: { entry: WeekEntry }) {
  const TypeIcon =
    entry.state === "done"
      ? CheckCircle2
      : entry.state === "scheduled"
        ? CalendarClock
        : entry.type === "check"
          ? ListChecks
          : ClipboardCheck
  const body = (
    <>
      <span className="flex items-start gap-1.5">
        <TypeIcon
          className={cn(
            "mt-0.5 size-3.5 shrink-0",
            entry.state === "done" ? "text-primary" : entry.state === "overdue" ? "text-destructive" : "text-muted-foreground",
          )}
          aria-hidden
        />
        <span
          className={cn(
            "text-pretty text-sm font-medium leading-snug",
            entry.state === "skipped" ? "text-muted-foreground line-through" : "text-foreground",
          )}
        >
          {entry.name}
        </span>
      </span>
      <span
        className={cn(
          "text-xs font-medium",
          entry.state === "overdue"
            ? "text-destructive"
            : entry.state === "today"
              ? "text-primary"
              : "text-muted-foreground",
        )}
      >
        {STATE_LABEL[entry.state]}
        {entry.type === "count" ? " · Count" : " · Quick check"}
      </span>
      {entry.responsible ? <span className="truncate text-xs text-muted-foreground">{entry.responsible}</span> : null}
      {entry.note ? <span className="line-clamp-2 text-xs italic text-muted-foreground">{entry.note}</span> : null}
    </>
  )
  const className = cn(
    "flex flex-col gap-0.5 rounded-md border px-2 py-1.5",
    entry.state === "scheduled"
      ? "border-dashed border-border bg-transparent"
      : entry.state === "overdue"
        ? "border-destructive/40 bg-destructive/5"
        : entry.state === "done" || entry.state === "skipped"
          ? "border-transparent bg-muted/60"
          : "border-border bg-background",
  )
  return entry.href ? (
    <Link
      href={entry.href}
      className={cn(className, "transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}
    >
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  )
}
