"use client"

import { useState, useTransition } from "react"
import { GripVertical, Plus, Trash2 } from "lucide-react"
import { toast } from "sonner"
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { deleteStorageArea, reorderStorageAreas, saveStorageArea } from "@/app/admin/inventory/setup-actions"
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
  const [order, setOrder] = useState(() => areas.map((a) => a.id))
  const [syncedAreas, setSyncedAreas] = useState(areas)
  const [armedId, setArmedId] = useState<string | null>(null)
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [announcement, setAnnouncement] = useState("")
  const [, startSave] = useTransition()

  if (syncedAreas !== areas) {
    setSyncedAreas(areas)
    setOrder(areas.map((a) => a.id))
  }

  const byId = new Map(areas.map((a) => [a.id, a]))
  const ordered = order.map((id) => byId.get(id)).filter((a): a is SetupArea => Boolean(a))

  function persist(next: string[], previous: string[]) {
    startSave(async () => {
      const result = await reorderStorageAreas({ locationId, ids: next })
      if (!result.ok) {
        setOrder(previous)
        toast.error(result.error ?? "Couldn't save the new order.")
      }
    })
  }

  function moveTo(id: string, targetIndex: number) {
    const from = order.indexOf(id)
    if (from === -1 || targetIndex < 0 || targetIndex >= order.length || from === targetIndex) return
    const next = [...order]
    next.splice(from, 1)
    next.splice(targetIndex, 0, id)
    const previous = order
    setOrder(next)
    const name = byId.get(id)?.name ?? "Area"
    setAnnouncement(`${name} moved to position ${targetIndex + 1} of ${next.length}.`)
    persist(next, previous)
  }

  function handleDragOver(e: React.DragEvent, overId: string) {
    if (!draggingId || draggingId === overId) return
    e.preventDefault()
    e.dataTransfer.dropEffect = "move"
    const from = order.indexOf(draggingId)
    const to = order.indexOf(overId)
    if (from === -1 || to === -1) return
    const next = [...order]
    next.splice(from, 1)
    next.splice(to, 0, draggingId)
    setOrder(next)
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        Drag areas by the handle to set the walk order used for counts. With a keyboard, focus the handle and use
        the arrow keys.
      </p>
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
        {ordered.length === 0 ? <li className="p-4 text-sm text-muted-foreground">No storage areas yet.</li> : null}
        {ordered.map((a, index) => (
          <li
            key={a.id}
            draggable={armedId === a.id}
            onDragStart={(e) => {
              setDraggingId(a.id)
              e.dataTransfer.effectAllowed = "move"
              e.dataTransfer.setData("text/plain", a.id)
              e.currentTarget.dataset.startOrder = order.join(",")
            }}
            onDragOver={(e) => handleDragOver(e, a.id)}
            onDrop={(e) => e.preventDefault()}
            onDragEnd={(e) => {
              const startOrder = e.currentTarget.dataset.startOrder?.split(",") ?? order
              setDraggingId(null)
              setArmedId(null)
              if (startOrder.join(",") !== order.join(",")) {
                setAnnouncement(`${a.name} moved to position ${order.indexOf(a.id) + 1} of ${order.length}.`)
                persist(order, startOrder)
              }
            }}
            className={`flex items-start gap-3 p-4 transition-opacity ${draggingId === a.id ? "opacity-50" : ""}`}
          >
            <button
              type="button"
              className="mt-7 flex size-8 shrink-0 cursor-grab items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
              aria-label={`Reorder ${a.name}, position ${index + 1} of ${ordered.length}`}
              aria-describedby={`area-reorder-help-${locationId}`}
              onPointerDown={() => setArmedId(a.id)}
              onPointerUp={() => setArmedId(null)}
              onKeyDown={(e) => {
                if (e.key === "ArrowUp") {
                  e.preventDefault()
                  moveTo(a.id, index - 1)
                } else if (e.key === "ArrowDown") {
                  e.preventDefault()
                  moveTo(a.id, index + 1)
                }
              }}
            >
              <GripVertical className="size-4" aria-hidden="true" />
            </button>
            <div className="min-w-0 flex-1">
              <AreaRow initial={a} sortOrder={index + 1} />
            </div>
          </li>
        ))}
      </ul>
      <span id={`area-reorder-help-${locationId}`} className="sr-only">
        Use the up and down arrow keys to move this area.
      </span>
      <span className="sr-only" aria-live="polite">
        {announcement}
      </span>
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
            sortOrder={ordered.length + 1}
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

function AreaRow({
  initial,
  sortOrder,
  onDone,
}: {
  initial: SetupArea
  sortOrder: number
  onDone?: () => void
}) {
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
        sortOrder,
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
        {!isNew ? <DeleteAreaButton area={initial} /> : null}
      </div>
    </form>
  )
}

function DeleteAreaButton({ area }: { area: SetupArea }) {
  const [open, setOpen] = useState(false)
  const [pending, start] = useTransition()

  function remove() {
    start(async () => {
      const result = await deleteStorageArea({ id: area.id })
      if (!result.ok) {
        setOpen(false)
        return void toast.error(result.error ?? "Couldn't delete.")
      }
      toast.success(`${area.name} deleted.`)
      setOpen(false)
    })
  }

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className="text-muted-foreground hover:text-destructive">
          <Trash2 className="size-4" aria-hidden="true" />
          <span className="sr-only">Delete {area.name}</span>
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete {area.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            {area.item_count > 0
              ? `${area.item_count} ${area.item_count === 1 ? "item is" : "items are"} assigned to this area and will be unassigned. `
              : ""}
            Routine checks for this area are removed too. This can&apos;t be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <Button variant="destructive" onClick={remove} disabled={pending}>
            {pending ? "Deleting…" : "Delete"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
