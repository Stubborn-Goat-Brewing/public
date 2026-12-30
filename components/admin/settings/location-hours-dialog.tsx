"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { CopyCheck } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { saveLocationHours } from "@/app/admin/settings/company-actions"
import { WEEK_ORDER, WEEKDAY_LONG, toHHMM, type HoursRow } from "@/lib/ops/hours"

type DayState = { open: boolean; opens: string; closes: string }

interface Props {
  location: { id: number; name: string }
  hours: HoursRow[]
  onClose: () => void
}

export function LocationHoursDialog({ location, hours, onClose }: Props) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [days, setDays] = useState<Record<number, DayState>>(() => {
    const byDay = new Map(hours.map((h) => [h.weekday, h]))
    return Object.fromEntries(
      WEEK_ORDER.map((d) => {
        const row = byDay.get(d)
        return [d, row ? { open: true, opens: toHHMM(row.opens_at), closes: toHHMM(row.closes_at) } : { open: false, opens: "15:00", closes: "22:00" }]
      }),
    )
  })

  const update = (day: number, patch: Partial<DayState>) => setDays((prev) => ({ ...prev, [day]: { ...prev[day], ...patch } }))

  function copyToOpenDays(day: number) {
    const source = days[day]
    setDays((prev) =>
      Object.fromEntries(
        Object.entries(prev).map(([d, s]) => [d, s.open ? { ...s, opens: source.opens, closes: source.closes } : s]),
      ),
    )
  }

  function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    const payload = WEEK_ORDER.filter((d) => days[d].open).map((d) => ({
      weekday: d,
      opens_at: days[d].opens,
      closes_at: days[d].closes,
    }))
    startTransition(async () => {
      const res = await saveLocationHours({ locationId: location.id, hours: payload })
      if (!res.ok) {
        setError(res.error ?? "Could not save hours.")
        return
      }
      toast.success(`Hours saved for ${location.name}`)
      onClose()
      router.refresh()
    })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{`Operating hours: ${location.name}`}</DialogTitle>
            <DialogDescription>
              Normal weekly hours in the location&apos;s timezone. A closing time earlier than the opening time means
              the location closes after midnight.
            </DialogDescription>
          </DialogHeader>

          <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
            {WEEK_ORDER.map((d) => {
              const s = days[d]
              const label = WEEKDAY_LONG[d]
              return (
                <li key={d} className="flex flex-wrap items-center gap-3 px-3 py-2">
                  <div className="flex w-32 items-center gap-2">
                    <Switch
                      id={`hours-open-${d}`}
                      checked={s.open}
                      onCheckedChange={(open) => update(d, { open })}
                      aria-label={`Open on ${label}`}
                    />
                    <label htmlFor={`hours-open-${d}`} className="text-sm font-medium text-foreground">
                      {label}
                    </label>
                  </div>
                  {s.open ? (
                    <div className="flex flex-1 items-center gap-2">
                      <Input
                        type="time"
                        required
                        value={s.opens}
                        onChange={(e) => update(d, { opens: e.target.value })}
                        aria-label={`${label} opening time`}
                        className="h-8 w-28"
                      />
                      <span className="text-sm text-muted-foreground">to</span>
                      <Input
                        type="time"
                        required
                        value={s.closes}
                        onChange={(e) => update(d, { closes: e.target.value })}
                        aria-label={`${label} closing time`}
                        className="h-8 w-28"
                      />
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="ml-auto size-8"
                        onClick={() => copyToOpenDays(d)}
                        aria-label={`Copy ${label} hours to every open day`}
                        title="Copy to every open day"
                      >
                        <CopyCheck className="size-4" aria-hidden />
                      </Button>
                    </div>
                  ) : (
                    <span className="text-sm text-muted-foreground">Closed</span>
                  )}
                </li>
              )
            })}
          </ul>

          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : "Save hours"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
