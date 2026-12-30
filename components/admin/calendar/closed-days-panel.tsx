"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Ban, Plus, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { deleteClosedDay, saveClosedDay } from "@/app/admin/calendar/actions"
import { formatClosureSpan, type ClosedDayRow } from "@/lib/ops/calendar"

type ClosureItem = ClosedDayRow & { locationName: string | null }

interface Props {
  closures: ClosureItem[]
  locations: { id: number; name: string }[]
  canManage: boolean
  today: string
  className?: string
}

export function ClosedDaysPanel({
  closures,
  locations,
  canManage,
  today,
  className = "mt-10 flex flex-col gap-4",
}: Props) {
  const router = useRouter()
  const [pendingId, setPendingId] = useState<string | null>(null)
  const [, startTransition] = useTransition()

  function remove(c: ClosureItem) {
    if (!window.confirm(`Remove "${c.name}" from the calendar?`)) return
    setPendingId(c.id)
    startTransition(async () => {
      const res = await deleteClosedDay(c.id)
      setPendingId(null)
      if (!res.ok) toast.error(res.error)
      else {
        toast.success("Closure removed")
        router.refresh()
      }
    })
  }

  return (
    <section aria-labelledby="closed-days-heading" className={className}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 id="closed-days-heading" className="text-lg font-semibold text-foreground">
            Closed days
          </h2>
          <p className="text-pretty text-sm leading-relaxed text-muted-foreground">
            Holidays, buyouts, and other days a location is closed. They show on the calendar for everyone.
          </p>
        </div>
        {canManage ? <AddClosureDialog locations={locations} today={today} /> : null}
      </div>

      {closures.length ? (
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
          {closures.map((c) => (
            <li key={c.id} className="flex items-center gap-3 px-4 py-3">
              <Ban aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-sm font-medium text-foreground">{c.name}</span>
                <span className="text-xs leading-relaxed text-muted-foreground">
                  {formatClosureSpan(c.starts_on, c.ends_on)} · {c.locationName ?? "All locations"}
                  {c.notes ? ` · ${c.notes}` : null}
                </span>
              </div>
              {canManage ? (
                <Button
                  variant="ghost"
                  size="icon"
                  disabled={pendingId === c.id}
                  onClick={() => remove(c)}
                  aria-label={`Remove ${c.name}`}
                >
                  <Trash2 className="size-4" aria-hidden />
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
          No upcoming closed days.
        </p>
      )}
    </section>
  )
}

function AddClosureDialog({ locations, today }: { locations: { id: number; name: string }[]; today: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()
  const [startsOn, setStartsOn] = useState(today)

  function submit(form: FormData) {
    const start = String(form.get("startsOn") ?? "")
    const end = String(form.get("endsOn") ?? "") || start
    const location = String(form.get("locationId") ?? "")
    setError(null)
    startTransition(async () => {
      const res = await saveClosedDay({
        name: String(form.get("name") ?? ""),
        locationId: location ? Number(location) : null,
        startsOn: start,
        endsOn: end,
        notes: String(form.get("notes") ?? "") || null,
      })
      if (!res.ok) {
        setError(res.error ?? "Couldn't save the closure.")
        return
      }
      toast.success("Closed day added")
      setOpen(false)
      router.refresh()
    })
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) {
          setError(null)
          setStartsOn(today)
        }
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm">
          <Plus className="size-4" aria-hidden />
          Add closed day
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add closed day</DialogTitle>
          <DialogDescription>Leave the last day blank for a single-day closure.</DialogDescription>
        </DialogHeader>
        <form action={submit} className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="closure-name">Name</Label>
            <Input id="closure-name" name="name" required maxLength={120} placeholder="Christmas Day" />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="closure-location">Location</Label>
            <select
              id="closure-location"
              name="locationId"
              defaultValue=""
              className="h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground"
            >
              <option value="">All locations</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-2">
              <Label htmlFor="closure-start">First day</Label>
              <Input
                id="closure-start"
                name="startsOn"
                type="date"
                required
                value={startsOn}
                onChange={(e) => setStartsOn(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="closure-end">Last day</Label>
              <Input id="closure-end" name="endsOn" type="date" min={startsOn} />
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="closure-notes">Notes (optional)</Label>
            <Textarea id="closure-notes" name="notes" maxLength={500} rows={2} />
          </div>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={isPending}>
              {isPending ? "Saving..." : "Add closed day"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
