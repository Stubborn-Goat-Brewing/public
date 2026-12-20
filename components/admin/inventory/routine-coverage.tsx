"use client"

import { useState, useTransition } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { setRoutineAssignment } from "@/app/admin/inventory/routine-actions"
import { AssigneeSelect } from "@/components/admin/inventory/assignee-select"
import {
  formatDueDate,
  todayInBarTz,
  upcomingDueDates,
  type RoutineSchedule,
  type StaffOption,
} from "@/lib/inventory/routines"

export interface RoutineAssignment {
  routine_id: string
  due_on: string
  user_id: string
}

const PAGE: Record<RoutineSchedule["frequency"], number> = { daily: 14, weekly: 8, monthly: 6 }

export function RoutineCoverage({
  routine,
  staff,
  defaultName,
  assignments,
}: {
  routine: RoutineSchedule & { id: string; name: string }
  staff: StaffOption[]
  defaultName: string | null
  assignments: RoutineAssignment[]
}) {
  const step = PAGE[routine.frequency]
  const [shown, setShown] = useState(step)
  const [overrides, setOverrides] = useState(() => new Map(assignments.map((a) => [a.due_on, a.user_id])))
  const [pendingDate, setPendingDate] = useState<string | null>(null)
  const [, start] = useTransition()

  const all = upcomingDueDates(routine, todayInBarTz(), 400)
  const dates = all.slice(0, shown)
  // Pre-assignments further out than the list shows still deserve a mention.
  const hiddenCount = [...overrides.keys()].filter((d) => !dates.includes(d)).length

  const change = (dueOn: string, userId: string | null) => {
    const previous = overrides.get(dueOn) ?? null
    setOverrides((m) => {
      const next = new Map(m)
      if (userId) next.set(dueOn, userId)
      else next.delete(dueOn)
      return next
    })
    setPendingDate(dueOn)
    start(async () => {
      const res = await setRoutineAssignment({ routineId: routine.id, dueOn, userId })
      setPendingDate(null)
      if (!res.ok) {
        setOverrides((m) => {
          const next = new Map(m)
          if (previous) next.set(dueOn, previous)
          else next.delete(dueOn)
          return next
        })
        toast.error(res.error ?? "Could not save.")
        return
      }
      toast.success(userId ? `${formatDueDate(dueOn)} reassigned.` : `${formatDueDate(dueOn)} back to the default.`)
    })
  }

  return (
    <div className="flex flex-col gap-3 rounded-md border border-border bg-muted/40 p-3">
      <p className="text-sm leading-relaxed text-muted-foreground">
        Hand specific days to someone else, for vacations or days off. Days left on the default go to{" "}
        <span className="text-foreground">{defaultName ?? "nobody (unassigned)"}</span>.
      </p>
      <ul className="flex flex-col divide-y divide-border">
        {dates.map((d) => {
          const assigned = overrides.get(d) ?? null
          return (
            <li key={d} className="flex items-center justify-between gap-3 py-2">
              <span className="text-sm text-foreground">
                {formatDueDate(d)}
                {assigned ? <span className="ml-2 text-xs font-medium text-primary">Covered</span> : null}
              </span>
              <AssigneeSelect
                value={assigned}
                staff={staff}
                noneLabel={defaultName ? `Default (${defaultName})` : "Default (unassigned)"}
                ariaLabel={`Who does ${routine.name} on ${formatDueDate(d)}`}
                onChange={(id) => change(d, id)}
                disabled={pendingDate === d}
                className="w-56"
              />
            </li>
          )
        })}
      </ul>
      <div className="flex flex-wrap items-center gap-3">
        {shown < all.length ? (
          <Button variant="outline" size="sm" onClick={() => setShown((n) => n + step)}>
            Show more dates
          </Button>
        ) : null}
        {hiddenCount > 0 ? (
          <span className="text-sm text-muted-foreground">
            {hiddenCount} more covered {hiddenCount === 1 ? "date" : "dates"} further out.
          </span>
        ) : null}
      </div>
    </div>
  )
}
