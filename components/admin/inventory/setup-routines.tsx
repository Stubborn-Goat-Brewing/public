"use client"

import { useState, useTransition } from "react"
import { Plus } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { deleteRoutine, saveRoutine } from "@/app/admin/inventory/routine-actions"
import { AssigneeSelect } from "@/components/admin/inventory/assignee-select"
import { RoutineCoverage, type RoutineAssignment } from "@/components/admin/inventory/routine-coverage"
import { ToggleRow } from "@/components/admin/inventory/toggle-row"
import type { SetupChecklist } from "@/components/admin/inventory/setup-checklists"
import { FREQUENCIES, FREQUENCY_LABELS, type Frequency } from "@/lib/inventory/item-setup"
import {
  WEEKDAY_LABELS,
  describeSchedule,
  staffName,
  type AssignMode,
  type RoleOption,
  type RoutineType,
  type StaffOption,
} from "@/lib/inventory/routines"

export interface SetupRoutine {
  id: string
  location_id: number
  checklist_id: string | null
  name: string
  routine_type: RoutineType
  frequency: Frequency
  weekday: number | null
  month_day: number | null
  grace_days: number
  is_active: boolean
  default_assignee_id: string | null
  assignee_role_key: string | null
}

const GRACE_OPTIONS = [0, 1, 2, 3, 5, 7] as const

function graceLabel(days: number) {
  return days === 0 ? "Overdue the next day" : `${days} day${days === 1 ? "" : "s"} late before overdue`
}

export function SetupRoutines({
  locations,
  routines,
  checklists,
  staff,
  roles,
  assignments,
}: {
  locations: { id: number; name: string }[]
  routines: SetupRoutine[]
  checklists: SetupChecklist[]
  staff: StaffOption[]
  roles: RoleOption[]
  assignments: RoutineAssignment[]
}) {
  if (locations.length === 0) return <p className="text-sm text-muted-foreground">Add a location first.</p>
  return (
    <Tabs defaultValue={String(locations[0].id)}>
      <TabsList>
        {locations.map((l) => (
          <TabsTrigger key={l.id} value={String(l.id)}>
            {l.name}
          </TabsTrigger>
        ))}
      </TabsList>
      {locations.map((l) => (
        <TabsContent key={l.id} value={String(l.id)} className="mt-4">
          <SiteSchedules
            locationId={l.id}
            routines={routines.filter((r) => r.location_id === l.id)}
            checklists={checklists}
            staff={staff}
            roles={roles}
            assignments={assignments}
          />
        </TabsContent>
      ))}
    </Tabs>
  )
}

function SiteSchedules({
  locationId,
  routines,
  checklists,
  staff,
  roles,
  assignments,
}: {
  locationId: number
  routines: SetupRoutine[]
  checklists: SetupChecklist[]
  staff: StaffOption[]
  roles: RoleOption[]
  assignments: RoutineAssignment[]
}) {
  const [editing, setEditing] = useState<string | "new" | null>(null)
  const [covering, setCovering] = useState<string | null>(null)
  const personName = (id: string | null) => {
    if (!id) return null
    const s = staff.find((p) => p.user_id === id)
    return s ? staffName(s) : "Former staff member"
  }
  const roleName = (key: string | null) => (key ? (roles.find((r) => r.key === key)?.name ?? key) : null)
  const responsible = (r: SetupRoutine) =>
    personName(r.default_assignee_id) ?? (r.assignee_role_key ? `Anyone with ${roleName(r.assignee_role_key)}` : null)
  const firstChecklist = checklists.find((c) => c.is_active) ?? checklists[0]
  const blank: SetupRoutine = {
    id: "",
    location_id: locationId,
    checklist_id: firstChecklist?.id ?? null,
    name: firstChecklist?.name ?? "",
    routine_type: firstChecklist?.checklist_type ?? "count",
    frequency: "weekly",
    weekday: 1,
    month_day: 1,
    grace_days: 2,
    is_active: true,
    default_assignee_id: null,
    assignee_role_key: null,
  }

  if (checklists.length === 0) {
    return <p className="text-sm text-muted-foreground">Add a checklist above before scheduling it.</p>
  }

  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
        {routines.length === 0 && editing !== "new" ? (
          <li className="p-4 text-sm text-muted-foreground">Nothing scheduled at this site yet.</li>
        ) : null}
        {routines.map((r) => (
          <li key={r.id} className="p-4">
            {editing === r.id ? (
              <ScheduleForm
                initial={r}
                checklists={checklists}
                staff={staff}
                roles={roles}
                onDone={() => setEditing(null)}
              />
            ) : (
              <div className="flex flex-col gap-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-foreground">{r.name}</span>
                      <Badge variant="secondary">{r.routine_type === "check" ? "Quick check" : "Count"}</Badge>
                      {r.is_active ? null : <Badge variant="outline">Paused</Badge>}
                    </div>
                    <p className="text-sm leading-relaxed text-muted-foreground">
                      {describeSchedule(r)} · {graceLabel(r.grace_days)}
                    </p>
                    <p className="text-sm leading-relaxed text-muted-foreground">
                      Responsible: <span className="text-foreground">{responsible(r) ?? "Unassigned"}</span>
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-expanded={covering === r.id}
                      onClick={() => setCovering(covering === r.id ? null : r.id)}
                    >
                      Cover dates
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setEditing(r.id)}>
                      Edit
                    </Button>
                  </div>
                </div>
                {covering === r.id ? (
                  <RoutineCoverage
                    routine={r}
                    staff={staff}
                    defaultName={responsible(r)}
                    assignments={assignments.filter((a) => a.routine_id === r.id)}
                  />
                ) : null}
              </div>
            )}
          </li>
        ))}
        {editing === "new" ? (
          <li className="p-4">
            <ScheduleForm
              initial={blank}
              checklists={checklists}
              staff={staff}
              roles={roles}
              onDone={() => setEditing(null)}
            />
          </li>
        ) : null}
      </ul>
      {editing === "new" ? null : (
        <Button variant="outline" size="sm" className="self-start" onClick={() => setEditing("new")}>
          <Plus className="size-4" aria-hidden />
          Add schedule
        </Button>
      )}
    </div>
  )
}

function ScheduleForm({
  initial,
  checklists,
  staff,
  roles,
  onDone,
}: {
  initial: SetupRoutine
  checklists: SetupChecklist[]
  staff: StaffOption[]
  roles: RoleOption[]
  onDone: () => void
}) {
  const [v, setV] = useState(initial)
  const [mode, setMode] = useState<AssignMode>(
    initial.default_assignee_id ? "person" : initial.assignee_role_key ? "role" : "none",
  )
  const [pending, start] = useTransition()
  const set = <K extends keyof SetupRoutine>(k: K, value: SetupRoutine[K]) => setV((s) => ({ ...s, [k]: value }))
  const idBase = initial.id || `new-${initial.location_id}`
  const selectable = checklists.filter((c) => c.is_active || c.id === initial.checklist_id)

  const save = () =>
    start(async () => {
      const res = await saveRoutine({
        id: v.id || null,
        locationId: v.location_id,
        checklistId: v.checklist_id,
        frequency: v.frequency,
        weekday: v.weekday,
        monthDay: v.month_day,
        graceDays: v.grace_days,
        isActive: v.is_active,
        defaultAssigneeId: mode === "person" ? v.default_assignee_id : null,
        assigneeRoleKey: mode === "role" ? v.assignee_role_key : null,
      })
      if (!res.ok) {
        toast.error(res.error ?? "Could not save.")
        return
      }
      toast.success("Schedule saved.")
      onDone()
    })

  const remove = () => {
    if (!window.confirm(`Delete this schedule for "${initial.name}"? Its past checklists will be removed too.`)) return
    start(async () => {
      const res = await deleteRoutine(initial.id)
      if (!res.ok) {
        toast.error(res.error ?? "Could not delete.")
        return
      }
      toast.success("Schedule deleted.")
      onDone()
    })
  }

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        save()
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <Label htmlFor={`${idBase}-checklist`}>Checklist</Label>
          <Select value={v.checklist_id ?? undefined} onValueChange={(id) => set("checklist_id", id)}>
            <SelectTrigger id={`${idBase}-checklist`}>
              <SelectValue placeholder="Choose a checklist" />
            </SelectTrigger>
            <SelectContent>
              {selectable.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.name} ({c.checklist_type === "check" ? "quick check" : "count"})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${idBase}-freq`}>Repeats</Label>
          <Select value={v.frequency} onValueChange={(f) => set("frequency", f as Frequency)}>
            <SelectTrigger id={`${idBase}-freq`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {FREQUENCIES.map((f) => (
                <SelectItem key={f} value={f}>
                  {FREQUENCY_LABELS[f]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {v.frequency === "weekly" ? (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${idBase}-weekday`}>Day of the week</Label>
            <Select value={String(v.weekday ?? 1)} onValueChange={(d) => set("weekday", Number(d))}>
              <SelectTrigger id={`${idBase}-weekday`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {WEEKDAY_LABELS.map((label, i) => (
                  <SelectItem key={label} value={String(i)}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}
        {v.frequency === "monthly" ? (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${idBase}-mday`}>Day of the month</Label>
            <Input
              id={`${idBase}-mday`}
              type="number"
              inputMode="numeric"
              min={1}
              max={28}
              value={v.month_day ?? 1}
              onChange={(e) => set("month_day", Math.min(28, Math.max(1, Number(e.target.value) || 1)))}
            />
          </div>
        ) : null}
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${idBase}-grace`}>Grace period</Label>
          <Select value={String(v.grace_days)} onValueChange={(d) => set("grace_days", Number(d))}>
            <SelectTrigger id={`${idBase}-grace`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {GRACE_OPTIONS.map((d) => (
                <SelectItem key={d} value={String(d)}>
                  {d === 0 ? "None" : `${d} day${d === 1 ? "" : "s"}`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-sm leading-relaxed text-muted-foreground">How long it can run late before it shows as overdue.</p>
        </div>
      </div>

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 text-sm font-medium text-foreground">Responsible</legend>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Who is responsible">
          {(["role", "person", "none"] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={mode === m}
              onClick={() => setMode(m)}
              className="rounded-full border border-border px-3 py-1 text-sm text-foreground transition-colors hover:bg-muted aria-checked:border-primary aria-checked:bg-primary aria-checked:text-primary-foreground"
            >
              {m === "role" ? "A role" : m === "person" ? "A person" : "Nobody"}
            </button>
          ))}
        </div>
        {mode === "role" ? (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${idBase}-role`}>Role</Label>
            <Select value={v.assignee_role_key ?? undefined} onValueChange={(k) => set("assignee_role_key", k)}>
              <SelectTrigger id={`${idBase}-role`}>
                <SelectValue placeholder="Choose a role" />
              </SelectTrigger>
              <SelectContent>
                {roles.map((r) => (
                  <SelectItem key={r.key} value={r.key}>
                    {r.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-sm leading-relaxed text-muted-foreground">
              Anyone with this role at the site can do it, and they all get the reminder.
            </p>
          </div>
        ) : null}
        {mode === "person" ? (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${idBase}-assignee`}>Person</Label>
            <AssigneeSelect
              id={`${idBase}-assignee`}
              value={v.default_assignee_id}
              staff={staff}
              onChange={(id) => set("default_assignee_id", id)}
            />
          </div>
        ) : null}
        <p className="text-sm leading-relaxed text-muted-foreground">
          Use Cover dates to hand a specific day to someone else.
        </p>
      </fieldset>

      <ToggleRow
        id={`${idBase}-active`}
        label="Active"
        hint="Paused schedules stop creating new checklists."
        checked={v.is_active}
        onChange={(c) => set("is_active", c)}
      />

      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" disabled={pending || !v.checklist_id || (mode === "role" && !v.assignee_role_key)}>
          {pending ? "Saving…" : "Save"}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone} disabled={pending}>
          Cancel
        </Button>
        {initial.id ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="ml-auto text-destructive hover:text-destructive"
            onClick={remove}
            disabled={pending}
          >
            Delete
          </Button>
        ) : null}
      </div>
    </form>
  )
}
