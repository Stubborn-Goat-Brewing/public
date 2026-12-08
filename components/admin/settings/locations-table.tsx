"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Pencil, Plus } from "lucide-react"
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
import { formatCountDate } from "@/lib/inventory/format"

export interface LocationRecord {
  id: number
  name: string
  address: string | null
  phone: string | null
  is_active: boolean
  opens_on: string | null
}

export function LocationsTable({ locations }: { locations: LocationRecord[] }) {
  const [editing, setEditing] = useState<LocationRecord | "new" | null>(null)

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
              <TableHead>Status</TableHead>
              <TableHead>
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {locations.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">
                  No locations yet.
                </TableCell>
              </TableRow>
            ) : (
              locations.map((l) => (
                <TableRow key={l.id}>
                  <TableCell className="font-medium text-foreground">{l.name}</TableCell>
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
                      {l.opens_on ? (
                        <span className="text-xs text-muted-foreground">Opens {formatCountDate(l.opens_on)}</span>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end">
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
    opens_on: location?.opens_on ?? "",
  })
  const [isActive, setIsActive] = useState(location?.is_active ?? true)

  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }))

  function submit(e: React.FormEvent) {
    e.preventDefault()
    startTransition(async () => {
      const result = await saveLocation({ id: location?.id ?? null, ...form, is_active: isActive })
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
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="loc-phone">Phone</Label>
              <Input id="loc-phone" type="tel" maxLength={40} autoComplete="tel" value={form.phone} onChange={set("phone")} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="loc-opens">Opening date</Label>
              <Input id="loc-opens" type="date" value={form.opens_on} onChange={set("opens_on")} />
            </div>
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
