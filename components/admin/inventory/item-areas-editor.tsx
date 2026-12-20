"use client"

import { useState, useTransition } from "react"
import { Plus, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"
import { removeItemArea, saveItemArea } from "@/app/admin/inventory/setup-actions"

export interface AreaOption {
  id: string
  name: string
  location_id: number
  location_name: string
  is_active: boolean
}

export interface ItemAreaRow {
  area_id: string
  shelf_order: number
  station_target_base: number | null
}

export type DisplayUnit = { name: string; factor: number }

export function ItemAreasEditor({
  productId,
  baseLabel,
  displayUnit,
  areas,
  assigned,
}: {
  productId: string
  baseLabel: string
  displayUnit?: DisplayUnit | null
  areas: AreaOption[]
  assigned: ItemAreaRow[]
}) {
  const [newArea, setNewArea] = useState<string | undefined>()
  const [pending, start] = useTransition()
  const areaById = new Map(areas.map((a) => [a.id, a]))
  const assignedIds = new Set(assigned.map((a) => a.area_id))
  const available = areas.filter((a) => a.is_active && !assignedIds.has(a.id))
  const sites = [...new Map(available.map((a) => [a.location_id, a.location_name])).entries()]

  function add() {
    if (!newArea) return
    start(async () => {
      const result = await saveItemArea({ productId, areaId: newArea, shelfOrder: 0, stationTargetBase: null })
      if (!result.ok) return void toast.error(result.error ?? "Couldn't add.")
      setNewArea(undefined)
      toast.success("Storage area added.")
    })
  }

  const sorted = [...assigned].sort((a, b) => {
    const x = areaById.get(a.area_id)
    const y = areaById.get(b.area_id)
    return (x?.location_id ?? 0) - (y?.location_id ?? 0) || (x?.name ?? "").localeCompare(y?.name ?? "")
  })

  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
        {sorted.length === 0 ? (
          <li className="p-4 text-sm text-muted-foreground">
            Not assigned to an area yet. Counts list it under &quot;Unassigned&quot;.
          </li>
        ) : null}
        {sorted.map((row) => {
          const area = areaById.get(row.area_id)
          return (
            <li key={row.area_id} className="p-4">
              <AreaRow
                productId={productId}
                baseLabel={baseLabel}
                displayUnit={displayUnit ?? null}
                label={area ? `${area.location_name} · ${area.name}` : "Unknown area"}
                initial={row}
              />
            </li>
          )
        })}
      </ul>
      {available.length > 0 ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="flex flex-col gap-1.5 sm:w-72">
            <Label htmlFor="item-add-area">Add to area</Label>
            <Select value={newArea} onValueChange={setNewArea}>
              <SelectTrigger id="item-add-area">
                <SelectValue placeholder="Choose an area" />
              </SelectTrigger>
              <SelectContent>
                {sites.map(([locationId, locationName]) => (
                  <SelectGroup key={locationId}>
                    <SelectLabel>{locationName}</SelectLabel>
                    {available
                      .filter((a) => a.location_id === locationId)
                      .map((a) => (
                        <SelectItem key={a.id} value={a.id}>
                          {a.name}
                        </SelectItem>
                      ))}
                  </SelectGroup>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button variant="outline" className="bg-transparent" onClick={add} disabled={!newArea || pending}>
            <Plus className="size-4" aria-hidden="true" />
            Add
          </Button>
        </div>
      ) : null}
    </div>
  )
}

function AreaRow({
  productId,
  baseLabel,
  displayUnit,
  label,
  initial,
}: {
  productId: string
  baseLabel: string
  displayUnit: DisplayUnit | null
  label: string
  initial: ItemAreaRow
}) {
  const factor = displayUnit?.factor ?? 1
  const targetLabel = displayUnit ? `${displayUnit.name}s` : baseLabel
  const [shelf, setShelf] = useState(String(initial.shelf_order))
  const [target, setTarget] = useState(
    initial.station_target_base === null ? "" : String(Math.round((initial.station_target_base / factor) * 10) / 10),
  )
  const [pending, start] = useTransition()
  const prefix = `ia-${initial.area_id}`

  function submit(e: React.FormEvent) {
    e.preventDefault()
    const targetValue = target.trim() === "" ? null : Number(target)
    if (targetValue !== null && (!Number.isFinite(targetValue) || targetValue < 0)) {
      return void toast.error("Enter a station target of zero or more.")
    }
    start(async () => {
      const result = await saveItemArea({
        productId,
        areaId: initial.area_id,
        shelfOrder: Math.max(0, Math.trunc(Number(shelf)) || 0),
        stationTargetBase: targetValue === null ? null : Math.round(targetValue * factor * 10_000) / 10_000,
      })
      if (!result.ok) return void toast.error(result.error ?? "Couldn't save.")
      toast.success("Saved.")
    })
  }

  function remove() {
    start(async () => {
      const result = await removeItemArea({ productId, areaId: initial.area_id })
      if (!result.ok) return void toast.error(result.error ?? "Couldn't remove.")
      toast.success("Removed from area.")
    })
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
      <p className="min-w-40 flex-1 text-sm font-medium text-foreground sm:pb-2">{label}</p>
      <div className="flex w-full flex-col gap-1.5 sm:w-24">
        <Label htmlFor={`${prefix}-shelf`}>Shelf order</Label>
        <Input
          id={`${prefix}-shelf`}
          type="number"
          inputMode="numeric"
          min={0}
          value={shelf}
          onChange={(e) => setShelf(e.target.value)}
        />
      </div>
      <div className="flex w-full flex-col gap-1.5 sm:w-36">
        <Label htmlFor={`${prefix}-target`}>{`Station target (${targetLabel})`}</Label>
        <Input
          id={`${prefix}-target`}
          type="number"
          inputMode="decimal"
          step="any"
          min={0}
          placeholder="Optional"
          value={target}
          onChange={(e) => setTarget(e.target.value)}
        />
      </div>
      <div className="flex gap-2">
        <Button type="button" variant="ghost" size="icon" onClick={remove} disabled={pending}>
          <Trash2 className="size-4" aria-hidden="true" />
          <span className="sr-only">{`Remove from ${label}`}</span>
        </Button>
        <Button type="submit" variant="outline" disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </Button>
      </div>
    </form>
  )
}
