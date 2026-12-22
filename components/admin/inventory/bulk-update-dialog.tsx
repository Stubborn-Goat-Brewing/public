"use client"

import { useMemo, useState, useTransition } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { bulkUpdateProducts } from "@/app/admin/inventory/actions"
import type { ProductStatus } from "@/lib/inventory/format"
import type { LocationOption, ProductRow } from "./product-details-form"

export type StorageAreaOption = { id: string; location_id: number; name: string; is_active: boolean }

type AreaChange = "none" | "add" | "remove"
type LocationChange = { par: string; stocked: "none" | "yes" | "no"; status: "none" | ProductStatus }

const SELECT_CLASS = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground"
const EMPTY_LOCATION: LocationChange = { par: "", stocked: "none", status: "none" }

export function BulkUpdateDialog({
  open,
  onOpenChange,
  products,
  locations,
  areas,
  areaMembership,
  onApplied,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  products: ProductRow[]
  locations: LocationOption[]
  areas: StorageAreaOption[]
  areaMembership: Map<string, Set<string>>
  onApplied: () => void
}) {
  const [areaChanges, setAreaChanges] = useState<Record<string, AreaChange>>({})
  const [locationChanges, setLocationChanges] = useState<Record<number, LocationChange>>({})
  const [pending, startTransition] = useTransition()

  const n = products.length

  const locationSummary = useMemo(() => {
    const out = new Map<number, { stocked: number; discontinued: number; pars: Set<number> }>()
    for (const l of locations) {
      const s = { stocked: 0, discontinued: 0, pars: new Set<number>() }
      for (const p of products) {
        const pl = p.product_locations.find((x) => x.location_id === l.id)
        if (pl?.is_stocked) s.stocked++
        if (pl?.status === "discontinue") s.discontinued++
        s.pars.add(pl?.par_level ?? 0)
      }
      out.set(l.id, s)
    }
    return out
  }, [locations, products])

  function reset() {
    setAreaChanges({})
    setLocationChanges({})
  }

  function setLocation(id: number, patch: Partial<LocationChange>) {
    setLocationChanges((prev) => ({ ...prev, [id]: { ...(prev[id] ?? EMPTY_LOCATION), ...patch } }))
  }

  const addAreaIds = Object.entries(areaChanges).filter(([, v]) => v === "add").map(([k]) => k)
  const removeAreaIds = Object.entries(areaChanges).filter(([, v]) => v === "remove").map(([k]) => k)

  const parErrors = Object.entries(locationChanges).filter(([, c]) => {
    const t = c.par.trim()
    return t !== "" && !(/^\d+$/.test(t) && Number(t) <= 100000)
  })

  const locationPayload = Object.entries(locationChanges)
    .map(([id, c]) => ({
      location_id: Number(id),
      par_level: c.par.trim() === "" ? null : Number(c.par.trim()),
      is_stocked: c.stocked === "none" ? null : c.stocked === "yes",
      status: c.status === "none" ? null : c.status,
    }))
    .filter((l) => l.par_level !== null || l.is_stocked !== null || l.status !== null)

  const changeCount =
    addAreaIds.length +
    removeAreaIds.length +
    locationPayload.reduce(
      (sum, l) => sum + (l.par_level !== null ? 1 : 0) + (l.is_stocked !== null ? 1 : 0) + (l.status !== null ? 1 : 0),
      0,
    )
  const discontinuing = locationPayload.filter((l) => l.status === "discontinue")

  function apply() {
    if (parErrors.length > 0) return void toast.error("Enter a whole-number par of 0 or more.")
    startTransition(async () => {
      const result = await bulkUpdateProducts({
        productIds: products.map((p) => p.id),
        addAreaIds,
        removeAreaIds,
        locations: locationPayload,
      })
      if (!result.ok) return void toast.error(result.error ?? "Couldn't update products.")
      toast.success(`Updated ${result.count ?? n} ${(result.count ?? n) === 1 ? "product" : "products"}.`)
      reset()
      onApplied()
    })
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return
        if (!next) reset()
        onOpenChange(next)
      }}
    >
      <DialogContent className="flex max-h-[90vh] flex-col gap-0 p-0 sm:max-w-2xl">
        <DialogHeader className="border-b border-border p-6">
          <DialogTitle>
            Bulk update {n} {n === 1 ? "product" : "products"}
          </DialogTitle>
          <DialogDescription className="text-pretty">
            Only the fields you change are applied. Everything left at &ldquo;No change&rdquo; stays as it is on each
            product.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-1 flex-col gap-8 overflow-y-auto p-6">
          {locations.map((l) => {
            const summary = locationSummary.get(l.id)
            const change = locationChanges[l.id] ?? EMPTY_LOCATION
            const locAreas = areas.filter((a) => a.location_id === l.id && a.is_active)
            const parHint =
              summary && summary.pars.size === 1 ? `Currently ${[...summary.pars][0]}` : "Currently mixed"
            return (
              <section key={l.id} aria-labelledby={`bulk-loc-${l.id}`} className="flex flex-col gap-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border pb-2">
                  <h3 id={`bulk-loc-${l.id}`} className="text-base font-semibold text-foreground">
                    {l.name}
                    {!l.is_active ? (
                      <span className="ml-2 text-xs font-normal text-muted-foreground">Not open yet</span>
                    ) : null}
                  </h3>
                  {summary ? (
                    <p className="text-xs text-muted-foreground">
                      Stocked {summary.stocked} of {n}
                      {summary.discontinued > 0 ? ` · ${summary.discontinued} discontinued` : ""}
                    </p>
                  ) : null}
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor={`bulk-par-${l.id}`}>Par</Label>
                    <Input
                      id={`bulk-par-${l.id}`}
                      inputMode="numeric"
                      placeholder="No change"
                      value={change.par}
                      onChange={(e) => setLocation(l.id, { par: e.target.value })}
                      aria-invalid={parErrors.some(([id]) => Number(id) === l.id)}
                      aria-describedby={`bulk-par-hint-${l.id}`}
                      className="h-9"
                    />
                    <span id={`bulk-par-hint-${l.id}`} className="text-xs text-muted-foreground">
                      {parHint}
                    </span>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor={`bulk-stocked-${l.id}`}>Stocked here</Label>
                    <select
                      id={`bulk-stocked-${l.id}`}
                      className={SELECT_CLASS}
                      value={change.stocked}
                      onChange={(e) => setLocation(l.id, { stocked: e.target.value as LocationChange["stocked"] })}
                    >
                      <option value="none">No change</option>
                      <option value="yes">Stocked</option>
                      <option value="no">Not stocked</option>
                    </select>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor={`bulk-status-${l.id}`}>Carry status</Label>
                    <select
                      id={`bulk-status-${l.id}`}
                      className={SELECT_CLASS}
                      value={change.status}
                      onChange={(e) => setLocation(l.id, { status: e.target.value as LocationChange["status"] })}
                    >
                      <option value="none">No change</option>
                      <option value="carry">Carry</option>
                      <option value="discontinue">Discontinue</option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-col gap-2">
                  <h4 className="text-sm font-medium text-foreground">Storage areas</h4>
                  {locAreas.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No storage areas set up for {l.name}.</p>
                  ) : (
                    <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
                      {locAreas.map((a) => {
                        const inArea = products.filter((p) => areaMembership.get(a.id)?.has(p.id)).length
                        const value = areaChanges[a.id] ?? "none"
                        return (
                          <li key={a.id} className="flex items-center justify-between gap-3 px-3 py-2">
                            <div className="flex min-w-0 flex-1 flex-col">
                              <span className="truncate text-sm font-medium text-foreground">{a.name}</span>
                              <span className="text-xs text-muted-foreground">
                                {inArea === 0 ? "None of the selected are here" : `${inArea} of ${n} here`}
                              </span>
                            </div>
                            <select
                              aria-label={`${a.name} change`}
                              className="h-9 w-36 shrink-0 rounded-md border border-input bg-background px-2 text-sm text-foreground"
                              value={value}
                              onChange={(e) =>
                                setAreaChanges((prev) => ({ ...prev, [a.id]: e.target.value as AreaChange }))
                              }
                            >
                              <option value="none">No change</option>
                              <option value="add" disabled={inArea === n}>
                                Add
                              </option>
                              <option value="remove" disabled={inArea === 0}>
                                Remove
                              </option>
                            </select>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </div>
              </section>
            )
          })}
        </div>

        <DialogFooter className="flex flex-col gap-3 border-t border-border p-6 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs leading-relaxed text-muted-foreground" aria-live="polite">
            {changeCount === 0
              ? "No changes yet."
              : `${changeCount} ${changeCount === 1 ? "change" : "changes"} to ${n} ${n === 1 ? "product" : "products"}.`}
            {discontinuing.length > 0
              ? " Discontinuing removes these items from that location's unplaced orders."
              : ""}
          </p>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
              Cancel
            </Button>
            <Button onClick={apply} disabled={pending || changeCount === 0}>
              {pending ? "Applying..." : "Apply changes"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
