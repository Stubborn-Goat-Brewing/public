"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Clock, Pencil, Plus } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { saveLocation } from "@/app/admin/settings/location-actions"
import { DEFAULT_TIMEZONE, US_TIMEZONES, timezoneLabel } from "@/lib/admin/timezones"
import { summarizeHours, type HoursRow } from "@/lib/ops/hours"
import { LocationHoursDialog } from "@/components/admin/settings/location-hours-dialog"

export interface LocationRecord {
  id: number
  name: string
  address: string | null
  phone: string | null
  is_active: boolean
  timezone: string
  hours?: HoursRow[]
}

export function LocationsTable({ locations }: { locations: LocationRecord[] }) {
  const [editing, setEditing] = useState<LocationRecord | "new" | null>(null)
  const [editingHours, setEditingHours] = useState<LocationRecord | null>(null)

  return (
    <div className="flex flex-col gap-4">
      <div className="flex justify-end">
        <Button onClick={() => setEditing("new")}>
          <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
          Add location
        </Button>
      </div>

      <div className="overflow-x-auto rounded-lg border border-border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Location</TableHead>
              <TableHead>Address</TableHead>
              <TableHead>Phone</TableHead>
              <TableHead>Hours</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {locations.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">
                  No locations yet.
                </TableCell>
              </TableRow>
            ) : (
              locations.map((l) => (
                <TableRow key={l.id}>
                  <TableCell>
                    <div className="flex flex-col">
                      <span className="font-medium text-foreground">{l.name}</span>
                      <span className="text-xs text-muted-foreground">{`${timezoneLabel(l.timezone)} time`}</span>
                    </div>
                  </TableCell>
                  <TableCell className="max-w-xs whitespace-pre-line text-muted-foreground">{l.address ?? "—"}</TableCell>
                  <TableCell className="whitespace-nowrap">
                    {l.phone ? (
                      <a href={`tel:${l.phone}`} className="text-foreground underline-offset-4 hover:underline">
                        {l.phone}
                      </a>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell>
                    {l.hours?.length ? (
                      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs leading-relaxed">
                        {summarizeHours(l.hours).map((g) => (
                          <div key={g.days} className="contents">
                            <dt className="font-medium text-foreground">{g.days}</dt>
                            <dd className="whitespace-nowrap text-muted-foreground">{g.hours}</dd>
                          </div>
                        ))}
                      </dl>
                    ) : (
                      <span className="text-xs text-muted-foreground">Not set</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-col gap-0.5">
                      <span
                        className={
                          l.is_active
                            ? "w-fit rounded-full bg-primary/15 px-2 py-0.5 text-xs font-medium text-primary"
                            : "w-fit rounded-full border border-border bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground"
                        }
                      >
                        {l.is_active ? "Active" : "Inactive"}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end gap-1">
                      <Button
                        size="icon"
                        variant="ghost"
                        onClick={() => setEditingHours(l)}
                        aria-label={`Edit hours for ${l.name}`}
                      >
                        <Clock className="h-4 w-4" aria-hidden="true" />
                      </Button>
                      <Button size="icon" variant="ghost" onClick={() => setEditing(l)} aria-label={`Edit ${l.name}`}>
                        <Pencil className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      {editing ? (
        <LocationDialog
          key={editing === "new" ? "new" : editing.id}
          location={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}

      {editingHours ? (
        <LocationHoursDialog
          key={editingHours.id}
          location={editingHours}
          hours={editingHours.hours ?? []}
          onClose={() => setEditingHours(null)}
        />
      ) : null}
    </div>
  )
}

function LocationDialog({ location, onClose }: { location: LocationRecord | null; onClose: () => void }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [form, setForm] = useState({
    name: location?.name ?? "",
    address: location?.address ?? "",
    phone: location?.phone ?? "",
  })
  const [isActive, setIsActive] = useState(location?.is_active ?? true)
  const [timezone, setTimezone] = useState(location?.timezone ?? DEFAULT_TIMEZONE)
  const knownTimezone = US_TIMEZONES.some((t) => t.value === timezone)

  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }))

  function submit(e: React.FormEvent) {
    e.preventDefault()
    startTransition(async () => {
      const result = await saveLocation({ id: location?.id ?? null, ...form, is_active: isActive, timezone })
      if (!result?.ok) {
        toast.error(result?.error ?? "Could not save location.")
        return
      }
      toast.success(location ? "Location updated." : "Location added. Set its par levels on the Products page.")
      onClose()
      router.refresh()
    })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{location ? `Edit ${location.name}` : "Add location"}</DialogTitle>
            <DialogDescription>
              Active locations can be counted and appear on the inventory overview. Par levels for every location are set on
              each product.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="loc-name">Name</Label>
            <Input id="loc-name" required maxLength={80} value={form.name} onChange={set("name")} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="loc-address">Address</Label>
            <textarea
              id="loc-address"
              rows={2}
              maxLength={300}
              value={form.address}
              onChange={set("address")}
              autoComplete="street-address"
              className="rounded-md border border-input bg-background px-3 py-2 text-sm leading-relaxed text-foreground"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="loc-phone">Phone</Label>
            <Input id="loc-phone" type="tel" maxLength={40} autoComplete="tel" value={form.phone} onChange={set("phone")} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="loc-timezone">Timezone</Label>
            <select
              id="loc-timezone"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              aria-describedby="loc-timezone-help"
              className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
            >
              {knownTimezone ? null : <option value={timezone}>{timezone}</option>}
              {US_TIMEZONES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
            <p id="loc-timezone-help" className="text-xs leading-relaxed text-muted-foreground">
              Used for shift times, task due dates, and daily reports at this location.
            </p>
          </div>
          <div className="flex items-center justify-between gap-3 rounded-md border border-border p-3">
            <div>
              <Label htmlFor="loc-active">Active</Label>
              <p className="text-xs leading-relaxed text-muted-foreground">Turn off for locations not yet open or closed.</p>
            </div>
            <Switch id="loc-active" checked={isActive} onCheckedChange={setIsActive} />
          </div>

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : "Save location"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
