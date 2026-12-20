"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useState, useTransition } from "react"
import { CheckCircle2, ClipboardCheck, ListChecks } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { assignRun, startRoutineCount } from "@/app/admin/inventory/routine-actions"
import { AssigneeSelect } from "@/components/admin/inventory/assignee-select"
import { DeleteRecordButton } from "@/components/admin/inventory/delete-record-button"
import { formatDueDate, type StaffOption } from "@/lib/inventory/routines"

export interface RunCard {
  id: string
  name: string
  type: "check" | "count"
  schedule: string
  dueOn: string
  state: "overdue" | "today" | "open" | "done"
  completedAt: string | null
  completedBy: string | null
  countId: string | null
  countOpen: boolean
  locationId: number
  assigneeId: string | null
  assigneeName: string | null
}

export function RoutineRunList({
  open,
  done,
  canRun,
  canDelete,
  canAssign,
  staff,
  viewerId,
  emptyHint,
}: {
  open: RunCard[]
  done: RunCard[]
  canRun: boolean
  canDelete: boolean
  canAssign: boolean
  staff: StaffOption[]
  viewerId: string
  emptyHint: string
}) {
  return (
    <div className="flex flex-col gap-6">
      {open.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">{emptyHint}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
          {open.map((run) => (
            <li key={run.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-start gap-3">
                {run.type === "check" ? (
                  <ListChecks className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden />
                ) : (
                  <ClipboardCheck className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden />
                )}
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-foreground">{run.name}</span>
                    <StateBadge state={run.state} />
                    {run.assigneeId === viewerId ? <Badge variant="outline">Assigned to you</Badge> : null}
                  </div>
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    {run.type === "check" ? "Quick check" : "Count"} · {run.schedule} · due {formatDueDate(run.dueOn)}
                  </p>
                  {canAssign ? null : (
                    <p className="text-sm leading-relaxed text-muted-foreground">
                      Responsible: <span className="text-foreground">{run.assigneeName ?? "Unassigned"}</span>
                    </p>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
                {canAssign ? <RunAssignee run={run} staff={staff} /> : null}
                {canDelete && !run.countId ? (
                  <DeleteRecordButton
                    kind="checklist"
                    id={run.id}
                    stayOnPage
                    label={`Delete ${run.name}, due ${formatDueDate(run.dueOn)}`}
                    description={`"${run.name}" due ${formatDueDate(run.dueOn)} will be removed from the list and won't come back for this period. The routine keeps its schedule.`}
                  />
                ) : null}
                {canRun ? <RunAction run={run} /> : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      {done.length > 0 ? (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-medium text-muted-foreground">Recently completed</h3>
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
            {done.map((run) => (
              <li key={run.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                <div className="flex min-w-0 items-center gap-2">
                  <CheckCircle2 className="size-4 shrink-0 text-primary" aria-hidden />
                  <span className="truncate text-foreground">{run.name}</span>
                  <span className="hidden text-muted-foreground sm:inline">· {formatDueDate(run.dueOn)}</span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="hidden truncate text-muted-foreground md:inline">{run.completedBy}</span>
                  <Link
                    href={
                      run.type === "check" ? `/admin/inventory/checklists/${run.id}` : `/admin/inventory/counts/${run.countId}`
                    }
                    className="font-medium text-primary underline-offset-4 hover:underline"
                  >
                    View
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}

function StateBadge({ state }: { state: RunCard["state"] }) {
  if (state === "overdue") return <Badge variant="destructive">Overdue</Badge>
  if (state === "today") return <Badge>Due today</Badge>
  return <Badge variant="secondary">Open</Badge>
}

function RunAssignee({ run, staff }: { run: RunCard; staff: StaffOption[] }) {
  const [value, setValue] = useState(run.assigneeId)
  const [pending, start] = useTransition()
  return (
    <AssigneeSelect
      value={value}
      staff={staff}
      ariaLabel={`Responsible for ${run.name}, due ${formatDueDate(run.dueOn)}`}
      disabled={pending}
      className="w-48"
      onChange={(userId) => {
        const previous = value
        setValue(userId)
        start(async () => {
          const res = await assignRun({ runId: run.id, userId })
          if (!res.ok) {
            setValue(previous)
            toast.error(res.error ?? "Could not reassign.")
            return
          }
          toast.success("Reassigned.")
        })
      }}
    />
  )
}

function RunAction({ run }: { run: RunCard }) {
  const router = useRouter()
  const [pending, start] = useTransition()

  if (run.type === "check") {
    return (
      <Button asChild size="sm" className="self-start sm:self-auto">
        <Link href={`/admin/inventory/checklists/${run.id}`}>Start checklist</Link>
      </Button>
    )
  }
  if (run.countId && run.countOpen) {
    return (
      <Button asChild size="sm" variant="outline" className="self-start sm:self-auto">
        <Link href={`/admin/inventory/counts/${run.countId}`}>Continue count</Link>
      </Button>
    )
  }
  return (
    <Button
      size="sm"
      className="self-start sm:self-auto"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const res = await startRoutineCount({ runId: run.id, locationId: run.locationId })
          if (!res.ok || !res.id) {
            toast.error(res.error ?? "Could not start the count.")
            return
          }
          router.push(`/admin/inventory/counts/${res.id}`)
        })
      }
    >
      {pending ? "Starting…" : "Start count"}
    </Button>
  )
}
