"use client"

import { useMemo, useState } from "react"
import { MoreHorizontal, Search } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { StockMovementDialog, type MovementMode } from "@/components/admin/inventory/stock-movement-dialog"
import { CONDITION_LABELS, type StockCondition } from "@/lib/inventory/stock"
import { formatBase, type BaseUnit, type ItemUnit } from "@/lib/inventory/units"

export interface StockLocation {
  id: number
  name: string
}

export interface StockArea {
  id: string
  location_id: number
  name: string
}

export interface StockBalance {
  locationId: number
  areaId: string | null
  condition: StockCondition
  qtyBase: number
  lastMovementAt: string | null
}

export interface StockItem {
  id: string
  name: string
  status: string
  kind: "consumable" | "reusable"
  baseUnit: BaseUnit
  category: string
  categorySort: number
  subcategory: string | null
  units: ItemUnit[]
  balances: StockBalance[]
}

export interface StockPermissions {
  record: boolean
  adjust: boolean
  returns: boolean
}

const ALL = "all"

const dateFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" })

export function StockTable({
  items,
  locations,
  areas,
  lastCountByLocation,
  can,
}: {
  items: StockItem[]
  locations: StockLocation[]
  areas: StockArea[]
  lastCountByLocation: Record<number, string>
  can: StockPermissions
}) {
  const [locationId, setLocationId] = useState<string>(locations[0] ? String(locations[0].id) : ALL)
  const [category, setCategory] = useState<string>(ALL)
  const [query, setQuery] = useState("")
  const [showEmpty, setShowEmpty] = useState(false)
  const [action, setAction] = useState<{ item: StockItem; mode: MovementMode } | null>(null)

  const categories = useMemo(
    () =>
      [...new Map(items.map((i) => [i.category, i.categorySort])).entries()]
        .sort((a, b) => a[1] - b[1])
        .map(([name]) => name),
    [items],
  )

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    const site = locationId === ALL ? null : Number(locationId)
    return items
      .filter((i) => category === ALL || i.category === category)
      .filter((i) => !q || i.name.toLowerCase().includes(q) || i.subcategory?.toLowerCase().includes(q))
      .map((item) => {
        const scoped = item.balances.filter((b) => site === null || b.locationId === site)
        const byCondition = new Map<StockCondition, number>()
        let last: string | null = null
        for (const b of scoped) {
          byCondition.set(b.condition, (byCondition.get(b.condition) ?? 0) + b.qtyBase)
          if (b.lastMovementAt && (!last || b.lastMovementAt > last)) last = b.lastMovementAt
        }
        return { item, usable: byCondition.get("usable") ?? 0, byCondition, last }
      })
      .filter((r) => showEmpty || r.byCondition.size > 0 || r.item.status !== "discontinue")
      .filter((r) => showEmpty || [...r.byCondition.values()].some((v) => v !== 0))
      .sort((a, b) => a.item.categorySort - b.item.categorySort || a.item.name.localeCompare(b.item.name))
  }, [items, locationId, category, query, showEmpty])

  const lastCount = locationId === ALL ? null : lastCountByLocation[Number(locationId)]
  const canAct = can.record || can.adjust || can.returns

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 md:flex-row md:items-end">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="stock-location">Location</Label>
          <Select value={locationId} onValueChange={setLocationId}>
            <SelectTrigger id="stock-location" className="md:w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {locations.map((l) => (
                <SelectItem key={l.id} value={String(l.id)}>
                  {l.name}
                </SelectItem>
              ))}
              <SelectItem value={ALL}>All locations</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="stock-category">Category</Label>
          <Select value={category} onValueChange={setCategory}>
            <SelectTrigger id="stock-category" className="md:w-60">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All categories</SelectItem>
              {categories.map((c) => (
                <SelectItem key={c} value={c}>
                  {c}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-1 flex-col gap-1.5">
          <Label htmlFor="stock-search">Search</Label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              id="stock-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Item or subcategory"
              className="pl-8"
            />
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm text-muted-foreground md:pb-2">
          <input type="checkbox" checked={showEmpty} onChange={(e) => setShowEmpty(e.target.checked)} className="size-4" />
          Show items with no stock
        </label>
      </div>

      <p className="text-sm text-muted-foreground">
        {rows.length} {rows.length === 1 ? "item" : "items"}
        {locationId !== ALL ? (
          <> · Last count {lastCount ? dateFormat.format(new Date(lastCount)) : "never"}</>
        ) : null}
      </p>

      <div className="overflow-x-auto rounded-md border border-border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Item</TableHead>
              <TableHead className="hidden md:table-cell">Category</TableHead>
              <TableHead className="text-right">Usable</TableHead>
              <TableHead className="hidden lg:table-cell">Other condition</TableHead>
              <TableHead className="hidden sm:table-cell">Last movement</TableHead>
              {canAct ? <TableHead className="w-12"><span className="sr-only">Actions</span></TableHead> : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="py-10 text-center text-sm text-muted-foreground">
                  No stock matches these filters.
                </TableCell>
              </TableRow>
            ) : (
              rows.map(({ item, usable, byCondition, last }) => {
                const ctx = { baseUnit: item.baseUnit, units: item.units }
                const other = [...byCondition.entries()].filter(([c, v]) => c !== "usable" && v !== 0)
                return (
                  <TableRow key={item.id}>
                    <TableCell>
                      <div className="font-medium text-foreground">{item.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {[item.subcategory, item.kind === "reusable" ? "Reusable" : null].filter(Boolean).join(" · ")}
                      </div>
                    </TableCell>
                    <TableCell className="hidden text-sm text-muted-foreground md:table-cell">{item.category}</TableCell>
                    <TableCell
                      className={
                        usable < 0 ? "text-right font-mono text-sm text-destructive" : "text-right font-mono text-sm"
                      }
                    >
                      {formatBase(usable, ctx)}
                    </TableCell>
                    <TableCell className="hidden lg:table-cell">
                      <div className="flex flex-wrap gap-1">
                        {other.length === 0 ? (
                          <span className="text-sm text-muted-foreground">—</span>
                        ) : (
                          other.map(([c, v]) => (
                            <Badge key={c} variant="outline" className="font-normal">
                              {CONDITION_LABELS[c]}: {formatBase(v, ctx)}
                            </Badge>
                          ))
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="hidden text-sm text-muted-foreground sm:table-cell">
                      {last ? dateFormat.format(new Date(last)) : "—"}
                    </TableCell>
                    {canAct ? (
                      <TableCell>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon" aria-label={`Actions for ${item.name}`}>
                              <MoreHorizontal className="size-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuLabel>Record</DropdownMenuLabel>
                            {can.record ? (
                              <>
                                <DropdownMenuItem onSelect={() => setAction({ item, mode: "decrease" })}>
                                  {item.kind === "reusable" ? "Breakage, loss, or retire" : "Waste, spoilage, or loss"}
                                </DropdownMenuItem>
                                <DropdownMenuItem onSelect={() => setAction({ item, mode: "transfer" })}>
                                  Transfer
                                </DropdownMenuItem>
                              </>
                            ) : null}
                            {can.returns ? (
                              <DropdownMenuItem onSelect={() => setAction({ item, mode: "return" })}>
                                Return to supplier
                              </DropdownMenuItem>
                            ) : null}
                            {can.adjust ? (
                              <>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem onSelect={() => setAction({ item, mode: "condition" })}>
                                  Change condition
                                </DropdownMenuItem>
                                <DropdownMenuItem onSelect={() => setAction({ item, mode: "correction" })}>
                                  Correction
                                </DropdownMenuItem>
                              </>
                            ) : null}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </TableCell>
                    ) : null}
                  </TableRow>
                )
              })
            )}
          </TableBody>
        </Table>
      </div>

      {action ? (
        <StockMovementDialog
          key={`${action.item.id}-${action.mode}`}
          item={action.item}
          mode={action.mode}
          locations={locations}
          areas={areas}
          defaultLocationId={locationId === ALL ? (locations[0]?.id ?? null) : Number(locationId)}
          onClose={() => setAction(null)}
        />
      ) : null}
    </div>
  )
}
