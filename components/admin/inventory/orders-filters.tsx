"use client"

import { useTransition } from "react"
import { usePathname, useRouter } from "next/navigation"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

const ALL_LOCATIONS = "all"

export function OrdersFilters({
  statusOptions,
  status,
  locations,
  location,
}: {
  statusOptions: readonly { value: string; label: string }[]
  status: string
  locations: { id: number; name: string }[]
  location: number | null
}) {
  const router = useRouter()
  const pathname = usePathname()
  const [isPending, startTransition] = useTransition()

  function navigate(nextStatus: string, nextLocation: number | null) {
    const params = new URLSearchParams({ status: nextStatus })
    if (nextLocation != null) params.set("location", String(nextLocation))
    startTransition(() => router.push(`${pathname}?${params.toString()}`))
  }

  return (
    <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:gap-4" aria-busy={isPending}>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="orders-status-filter" className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Status
        </Label>
        <Select value={status} onValueChange={(value) => navigate(value, location)}>
          <SelectTrigger id="orders-status-filter" className="w-full sm:w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {statusOptions.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {locations.length > 1 ? (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="orders-location-filter" className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Location
          </Label>
          <Select
            value={location == null ? ALL_LOCATIONS : String(location)}
            onValueChange={(value) => navigate(status, value === ALL_LOCATIONS ? null : Number(value))}
          >
            <SelectTrigger id="orders-location-filter" className="w-full sm:w-56">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_LOCATIONS}>All locations</SelectItem>
              {locations.map((l) => (
                <SelectItem key={l.id} value={String(l.id)}>
                  {l.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
    </div>
  )
}
