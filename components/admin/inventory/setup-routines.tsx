"use client"

import { useState, useTransition } from "react"
import { Plus } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { deleteRoutine, saveRoutine } from "@/app/admin/inventory/routine-actions"
import { AssigneeSelect } from "@/components/admin/inventory/assignee-select"
import { RoutineCoverage, type RoutineAssignment } from "@/components/admin/inventory/routine-coverage"
import { FREQUENCIES, FREQUENCY_LABELS, type Frequency } from "@/lib/inventory/item-setup"
import {
  ROUTINE_TYPES,
  ROUTINE_TYPE_LABELS,
  WEEKDAY_LABELS,
  describeSchedule,
  staffName,
  type RoutineType,
  type StaffOption,
} from "@/lib/inventory/routines"

export interface SetupRoutine {
  id: string
  location_id: number
  name: string
  routine_type: RoutineType
  frequency: Frequency
  weekday: number | null
  month_day: number | null
  category_ids: number[]
  include_perishables: boolean
  include_stations: boolean
  critical_only: boolean
  is_active: boolean
  default_assignee_id: string | null
}

type Category = { id: number; name: string }

export function SetupRoutines({
  locations,
  routines,
  categories,
  staff,
  assignments,
}: {
  locations: { id: number; name: string }[]
  routines: SetupRoutine[]
  categories: Category[]
  staff: StaffOption[]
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
          <SiteRoutines
            locationId={l.id}
            routines={routines.filter((r) => r.location_id === l.id)}
            categories={categories}
            staff={staff}
            assignments={assignments}
          />
        </TabsContent>
      ))}
    </Tabs>
  )
}

function SiteRoutines({
  locationId,
  routines,
  categories,
  staff,
  assignments,
}: {
  locationId: number
  routines: SetupRoutine[]
  categories: Category[]
  staff: StaffOption[]
  assignments: RoutineAssignment[]
}) {
  const [editing, setEditing] = useState<string | "new" | null>(null)
  const [covering, setCovering] = useState<string | null>(null)
  const nameOf = (id: string | null) => {
    if (!id) return null
    const s = staff.find((p) => p.user_id === id)
    return s ? staffName(s) : "Former staff member"
  }
  const blank: SetupRoutine = {
    id: "",
    location_id: locationId,
    name: "",
    routine_type: "check",
    frequency: "daily",
    weekday: 1,
    month_day: 1,
    category_ids: [],
    include_perishables: false,
    include_stations: false,
    critical_only: false,
    is_active: true,
    default_assignee_id: null,
  }
  const categoryName = new Map(categories.map((c) => [c.id, c.name]))

  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
        {routines.length === 0 && editing !== "new" ? (
          <li className="p-4 text-sm text-muted-foreground">No routines yet.</li>
        ) : null}
        {routines.map((r) => (
          <li key={r.id} className="p-4">
            {editing === r.id ? (
              <RoutineForm initial={r} categories={categories} staff={staff} onDone={() => setEditing(null)} />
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
                    {describeSchedule(r)} ·{" "}
                    {r.category_ids.length
                      ? r.category_ids.map((id) => categoryName.get(id) ?? "Unknown").join(", ")
                      : r.include_perishables
                        ? "Perishables"
                        : "All stocked items"}
                    {r.include_perishables && r.category_ids.length ? " + perishables" : ""}
                    {r.include_stations ? " · incl. stations" : ""}
                    {r.critical_only ? " · critical items only" : ""}
                  </p>
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    Responsible:{" "}
                    <span className="text-foreground">{nameOf(r.default_assignee_id) ?? "Unassigned"}</span>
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
                  defaultName={nameOf(r.default_assignee_id)}
                  assignments={assignments.filter((a) => a.routine_id === r.id)}
                />
              ) : null}
              </div>
            )}
          </li>
        ))}
        {editing === "new" ? (
          <li className="p-4">
            <RoutineForm initial={blank} categories={categories} staff={staff} onDone={() => setEditing(null)} />
          </li>
        ) : null}
      </ul>
      {editing === "new" ? null : (
        <Button variant="outline" size="sm" className="self-start" onClick={() => setEditing("new")}>
          <Plus className="size-4" aria-hidden />
          Add routine
        </Button>
      )}
    </div>
  )
}

function RoutineForm({
  initial,
  categories,
  staff,
  onDone,
}: {
  initial: SetupRoutine
  categories: Category[]
  staff: StaffOption[]
  onDone: () => void
}) {
  const [v, setV] = useState(initial)
  const [pending, start] = useTransition()
  const set = <K extends keyof SetupRoutine>(k: K, value: SetupRoutine[K]) => setV((s) => ({ ...s, [k]: value }))
  const idBase = initial.id || `new-${initial.location_id}`
  const isCheck = v.routine_type === "check"

  const toggleCategory = (id: number) =>
    set("category_ids", v.category_ids.includes(id) ? v.category_ids.filter((c) => c !== id) : [...v.category_ids, id])

  const save = () =>
    start(async () => {
      const res = await saveRoutine({
        id: v.id || null,
        locationId: v.location_id,
        name: v.name,
        routineType: v.routine_type,
        frequency: v.frequency,
        weekday: v.weekday,
        monthDay: v.month_day,
        categoryIds: v.category_ids,
        includePerishables: v.include_perishables,
        includeStations: v.include_stations,
        criticalOnly: v.critical_only,
        isActive: v.is_active,
        defaultAssigneeId: v.default_assignee_id,
      })
      if (!res.ok) {
        toast.error(res.error ?? "Could not save.")
        return
      }
      toast.success("Routine saved.")
      onDone()
    })

  const remove = () => {
    if (!window.confirm(`Delete "${initial.name}"? Its past checklists will be removed too.`)) return
    start(async () => {
      const res = await deleteRoutine(initial.id)
      if (!res.ok) {
        toast.error(res.error ?? "Could not delete.")
        return
      }
      toast.success("Routine deleted.")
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
          <Label htmlFor={`${idBase}-name`}>Name</Label>
          <Input
            id={`${idBase}-name`}
            value={v.name}
            maxLength={80}
            placeholder="Opening bar check"
            onChange={(e) => set("name", e.target.value)}
            required
          />
        </div>
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <Label htmlFor={`${idBase}-assignee`}>Responsible person</Label>
          <AssigneeSelect
            id={`${idBase}-assignee`}
            value={v.default_assignee_id}
            staff={staff}
            onChange={(id) => set("default_assignee_id", id)}
          />
          <p className="text-sm leading-relaxed text-muted-foreground">
            Assigned to each new checklist by default. Use Cover dates to hand specific days to someone else.
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${idBase}-type`}>Type</Label>
          <Select value={v.routine_type} onValueChange={(t) => set("routine_type", t as RoutineType)}>
            <SelectTrigger id={`${idBase}-type`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ROUTINE_TYPES.map((t) => (
                <SelectItem key={t} value={t}>
                  {ROUTINE_TYPE_LABELS[t]}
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
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium text-foreground">Categories</legend>
        <p className="text-sm leading-relaxed text-muted-foreground">
          {isCheck
            ? "Leave all unselected to check every stocked item."
            : "Leave all unselected for a full count of the site."}
        </p>
        <div className="flex flex-wrap gap-2">
          {categories.map((c) => {
            const on = v.category_ids.includes(c.id)
            return (
              <button
                key={c.id}
                type="button"
                aria-pressed={on}
                onClick={() => toggleCategory(c.id)}
                className="rounded-full border border-border px-3 py-1 text-sm text-foreground transition-colors hover:bg-muted aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground"
              >
                {c.name}
              </button>
            )
          })}
        </div>
      </fieldset>

      {isCheck ? (
        <div className="flex flex-col gap-3">
          <ToggleRow
            id={`${idBase}-perish`}
            label="Include perishables"
            hint="Adds every perishable item, whatever its category."
            checked={v.include_perishables}
            onChange={(c) => set("include_perishables", c)}
          />
          <ToggleRow
            id={`${idBase}-stations`}
            label="Check service stations too"
            hint="Each item is also listed at the stations it's stocked in."
            checked={v.include_stations}
            onChange={(c) => set("include_stations", c)}
          />
          <ToggleRow
            id={`${idBase}-critical`}
            label="Critical items only"
            hint="Only items with a low-stock alert set at this site."
            checked={v.critical_only}
            onChange={(c) => set("critical_only", c)}
          />
        </div>
      ) : null}
      <ToggleRow
        id={`${idBase}-active`}
        label="Active"
        hint="Paused routines stop creating new checklists."
        checked={v.is_active}
        onChange={(c) => set("is_active", c)}
      />

      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" disabled={pending}>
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

function ToggleRow({
  id,
  label,
  hint,
  checked,
  onChange,
}: {
  id: string
  label: string
  hint: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <Label htmlFor={id}>{label}</Label>
        <p className="text-sm leading-relaxed text-muted-foreground">{hint}</p>
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  )
}
