"use client"

import { useState, useTransition } from "react"
import { Plus } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { deleteChecklist, saveChecklist } from "@/app/admin/inventory/routine-actions"
import { ToggleRow } from "@/components/admin/inventory/toggle-row"
import { ROUTINE_TYPES, ROUTINE_TYPE_LABELS, type RoutineType } from "@/lib/inventory/routines"

export interface SetupChecklist {
  id: string
  name: string
  checklist_type: RoutineType
  category_ids: number[]
  include_perishables: boolean
  include_stations: boolean
  critical_only: boolean
  is_active: boolean
}

type Category = { id: number; name: string }

export function describeChecklistScope(c: SetupChecklist, categoryName: Map<number, string>) {
  const scope = c.category_ids.length
    ? c.category_ids.map((id) => categoryName.get(id) ?? "Unknown").join(", ")
    : c.include_perishables
      ? "Perishables"
      : "All stocked items"
  return [
    scope + (c.include_perishables && c.category_ids.length ? " + perishables" : ""),
    c.include_stations ? "incl. stations" : null,
    c.critical_only ? "critical items only" : null,
  ]
    .filter(Boolean)
    .join(" · ")
}

export function SetupChecklists({
  checklists,
  categories,
  scheduleCounts,
}: {
  checklists: SetupChecklist[]
  categories: Category[]
  scheduleCounts: Record<string, number>
}) {
  const [editing, setEditing] = useState<string | "new" | null>(null)
  const categoryName = new Map(categories.map((c) => [c.id, c.name]))
  const blank: SetupChecklist = {
    id: "",
    name: "",
    checklist_type: "count",
    category_ids: [],
    include_perishables: false,
    include_stations: false,
    critical_only: false,
    is_active: true,
  }

  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
        {checklists.length === 0 && editing !== "new" ? (
          <li className="p-4 text-sm text-muted-foreground">No checklists yet.</li>
        ) : null}
        {checklists.map((c) => {
          const uses = scheduleCounts[c.id] ?? 0
          return (
            <li key={c.id} className="p-4">
              {editing === c.id ? (
                <ChecklistForm initial={c} categories={categories} uses={uses} onDone={() => setEditing(null)} />
              ) : (
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-foreground">{c.name}</span>
                      <Badge variant="secondary">{c.checklist_type === "check" ? "Quick check" : "Count"}</Badge>
                      {c.is_active ? null : <Badge variant="outline">Off</Badge>}
                    </div>
                    <p className="text-sm leading-relaxed text-muted-foreground">
                      {describeChecklistScope(c, categoryName)}
                    </p>
                    <p className="text-sm leading-relaxed text-muted-foreground">
                      {uses === 0 ? "Not scheduled" : `${uses} schedule${uses === 1 ? "" : "s"}`}
                    </p>
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => setEditing(c.id)}>
                    Edit
                  </Button>
                </div>
              )}
            </li>
          )
        })}
        {editing === "new" ? (
          <li className="p-4">
            <ChecklistForm initial={blank} categories={categories} uses={0} onDone={() => setEditing(null)} />
          </li>
        ) : null}
      </ul>
      {editing === "new" ? null : (
        <Button variant="outline" size="sm" className="self-start" onClick={() => setEditing("new")}>
          <Plus className="size-4" aria-hidden />
          Add checklist
        </Button>
      )}
    </div>
  )
}

function ChecklistForm({
  initial,
  categories,
  uses,
  onDone,
}: {
  initial: SetupChecklist
  categories: Category[]
  uses: number
  onDone: () => void
}) {
  const [v, setV] = useState(initial)
  const [pending, start] = useTransition()
  const set = <K extends keyof SetupChecklist>(k: K, value: SetupChecklist[K]) => setV((s) => ({ ...s, [k]: value }))
  const idBase = initial.id || "new-checklist"
  const isCheck = v.checklist_type === "check"

  const toggleCategory = (id: number) =>
    set("category_ids", v.category_ids.includes(id) ? v.category_ids.filter((c) => c !== id) : [...v.category_ids, id])

  const save = () =>
    start(async () => {
      const res = await saveChecklist({
        id: v.id || null,
        name: v.name,
        checklistType: v.checklist_type,
        categoryIds: v.category_ids,
        includePerishables: v.include_perishables,
        includeStations: v.include_stations,
        criticalOnly: v.critical_only,
        isActive: v.is_active,
      })
      if (!res.ok) {
        toast.error(res.error ?? "Could not save.")
        return
      }
      toast.success("Checklist saved.")
      onDone()
    })

  const remove = () => {
    if (!window.confirm(`Delete "${initial.name}"?`)) return
    start(async () => {
      const res = await deleteChecklist(initial.id)
      if (!res.ok) {
        toast.error(res.error ?? "Could not delete.")
        return
      }
      toast.success("Checklist deleted.")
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
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${idBase}-name`}>Name</Label>
          <Input
            id={`${idBase}-name`}
            value={v.name}
            maxLength={80}
            placeholder="Weekly bar inventory"
            onChange={(e) => set("name", e.target.value)}
            required
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${idBase}-type`}>Type</Label>
          <Select value={v.checklist_type} onValueChange={(t) => set("checklist_type", t as RoutineType)}>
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
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium text-foreground">Categories</legend>
        <p className="text-sm leading-relaxed text-muted-foreground">
          {isCheck
            ? "Leave all unselected to check every stocked item."
            : "Leave all unselected to count every stocked item at the site."}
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
            hint="Only items with a low-stock alert set at the site."
            checked={v.critical_only}
            onChange={(c) => set("critical_only", c)}
          />
        </div>
      ) : null}
      <ToggleRow
        id={`${idBase}-active`}
        label="Available"
        hint="Turned-off checklists can't be started and their schedules stop creating new checklists."
        checked={v.is_active}
        onChange={(c) => set("is_active", c)}
      />
      {initial.id && uses > 0 ? (
        <p className="text-sm leading-relaxed text-muted-foreground">
          Changes apply to all {uses} schedule{uses === 1 ? "" : "s"} using this checklist. Counts already started keep
          their item list.
        </p>
      ) : null}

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
