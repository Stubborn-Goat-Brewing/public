"use client"

import { useState } from "react"
import { Pencil } from "lucide-react"
import { Button } from "@/components/ui/button"
import { LocationHoursDialog } from "@/components/admin/settings/location-hours-dialog"
import { WEEK_ORDER, WEEKDAY_LONG, formatSpan, type HoursRow } from "@/lib/ops/hours"

export interface LocationHours {
  id: number
  name: string
  is_active: boolean
  hours: HoursRow[]
}

export function LocationHoursList({ locations }: { locations: LocationHours[] }) {
  const [editing, setEditing] = useState<LocationHours | null>(null)

  if (!locations.length) {
    return (
      <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
        No locations yet. Add one under Company settings.
      </p>
    )
  }

  return (
    <>
      <ul className="grid gap-4 md:grid-cols-2">
        {locations.map((l) => {
          const byDay = new Map(l.hours.map((h) => [h.weekday, h]))
          return (
            <li key={l.id} className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 flex-col">
                  <h3 className="truncate text-sm font-semibold text-foreground">{l.name}</h3>
                  <span className="text-xs text-muted-foreground">
                    {l.hours.length ? `Open ${l.hours.length} ${l.hours.length === 1 ? "day" : "days"} a week` : "Hours not set"}
                    {l.is_active ? "" : " · Not yet open"}
                  </span>
                </div>
                <Button size="sm" variant="outline" onClick={() => setEditing(l)} aria-label={`Edit hours for ${l.name}`}>
                  <Pencil className="size-4" aria-hidden />
                  Edit
                </Button>
              </div>
              <dl className="flex flex-col divide-y divide-border text-sm">
                {WEEK_ORDER.map((d) => {
                  const row = byDay.get(d)
                  return (
                    <div key={d} className="flex items-center justify-between gap-3 py-1.5">
                      <dt className="text-muted-foreground">{WEEKDAY_LONG[d]}</dt>
                      <dd className={row ? "tabular-nums text-foreground" : "text-muted-foreground"}>
                        {row ? formatSpan(row.opens_at, row.closes_at) : "Closed"}
                      </dd>
                    </div>
                  )
                })}
              </dl>
            </li>
          )
        })}
      </ul>

      {editing ? (
        <LocationHoursDialog
          key={editing.id}
          location={editing}
          hours={editing.hours}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </>
  )
}
