"use client"

import { useState, useTransition } from "react"
import { Plus } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { saveStorageArea } from "@/app/admin/inventory/setup-actions"
import { AREA_TYPES, AREA_TYPE_LABELS, type AreaType } from "@/lib/inventory/item-setup"

export interface SetupArea {
  id: string
  location_id: number
  name: string
  area_type: AreaType
  sort_order: number
  is_active: boolean
  item_count: number
}

export function SetupAreas({
  locations,
  areas,
}: {
  locations: { id: number; name: string }[]
  areas: SetupArea[]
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
          <SiteAreas locationId={l.id} areas={areas.filter((a) => a.location_id === l.id)} />
        </TabsContent>
      ))}
    </Tabs>
  )
}

function SiteAreas({ locationId, areas }: { locationId: number; areas: SetupArea[] }) {
  const [adding, setAdding] = useState(false)
  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
        {areas.length === 0 ? <li className="p-4 text-sm text-muted-foreground">No storage areas yet.</li> : null}
        {areas.map((a) => (
          <li key={a.id} className="p-4">
            <AreaRow initial={a} />
          </li>
        ))}
      </ul>
      {adding ? (
        <div className="rounded-lg border border-dashed border-border bg-card p-4">
          <AreaRow
            initial={{
              id: "",
              location_id: locationId,
              name: "",
              area_type: "storage",
              sort_order: areas.length + 1,
              is_active: true,
              item_count: 0,
            }}
            onDone={() => setAdding(false)}
          />
        </div>
      ) : (
        <Button variant="outline" className="self-start bg-transparent" onClick={() => setAdding(true)}>
          <Plus className="size-4" aria-hidden="true" />
          Add storage area
        </Button>
      )}
    </div>
  )
}

function AreaRow({ initial, onDone }: { initial: SetupArea; onDone?: () => void }) {
  const [draft, setDraft] = useState(initial)
  const [pending, start] = useTransition()
  const isNew = initial.id === ""
  const prefix = `area-${isNew ? `new-${initial.location_id}` : initial.id}`

  function submit(e: React.FormEvent) {
    e.preventDefault()
    start(async () => {
      const result = await saveStorageArea({
        id: isNew ? null : draft.id,
        locationId: draft.location_id,
        name: draft.name,
        areaType: draft.area_type,
        sortOrder: draft.sort_order,
        isActive: draft.is_active,
      })
      if (!result.ok) return void toast.error(result.error ?? "Couldn't save.")
      toast.success(isNew ? "Storage area added." : "Storage area saved.")
      onDone?.()
    })
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
      <div className="flex min-w-44 flex-1 flex-col gap-1.5">
        <Label htmlFor={`${prefix}-name`}>
          Name{!isNew ? <span className="ml-1 text-xs text-muted-foreground">({initial.item_count} items)</span> : null}
        </Label>
        <Input
          id={`${prefix}-name`}
          value={draft.name}
          maxLength={60}
          required
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
        />
      </div>
      <div className="flex w-full flex-col gap-1.5 sm:w-48">
        <Label htmlFor={`${prefix}-type`}>Type</Label>
        <Select value={draft.area_type} onValueChange={(v) => setDraft({ ...draft, area_type: v as AreaType })}>
          <SelectTrigger id={`${prefix}-type`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {AREA_TYPES.map((t) => (
              <SelectItem key={t} value={t}>
                {AREA_TYPE_LABELS[t]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex w-full flex-col gap-1.5 sm:w-24">
        <Label htmlFor={`${prefix}-order`}>Walk order</Label>
        <Input
          id={`${prefix}-order`}
          type="number"
          inputMode="numeric"
          min={0}
          max={9999}
          value={draft.sort_order}
          onChange={(e) => setDraft({ ...draft, sort_order: Number(e.target.value) || 0 })}
        />
      </div>
      <div className="flex h-9 items-center gap-2">
        <Switch
          id={`${prefix}-active`}
          checked={draft.is_active}
          onCheckedChange={(v) => setDraft({ ...draft, is_active: v })}
        />
        <Label htmlFor={`${prefix}-active`}>Active</Label>
      </div>
      <div className="flex gap-2">
        <Button type="submit" variant={isNew ? "default" : "outline"} disabled={pending}>
          {pending ? "Saving…" : isNew ? "Add" : "Save"}
        </Button>
        {onDone ? (
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        ) : null}
      </div>
    </form>
  )
}
