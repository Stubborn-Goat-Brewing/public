"use client"

import { useMemo, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { AlertTriangle, Clock, Search } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { CountStatusBadge } from "./status-badge"
import { CountEntryForm, type EntryItem } from "./count-entry"
import {
  finalizeCountV2,
  getCountReview,
  saveCountLineV2,
  setCountCutoff,
  type ReviewRow,
} from "@/app/admin/inventory/count-actions"
import { formatDateTime, type CountStatus } from "@/lib/inventory/format"
import { formatBase, type CountEntry } from "@/lib/inventory/units"
import { cn } from "@/lib/utils"

export interface CountV2 {
  id: string
  status: CountStatus
  location_name: string
  scope: "full" | "partial"
  cutoff_at: string
  notes: string | null
  created_by_email: string | null
  submitted_at: string | null
  submitted_by_email: string | null
}

export interface CountLineV2 {
  id: string
  product_id: string
  name: string
  brand: string
  sku: string
  barcode: string | null
  category_id: number | null
  area_name: string
  qty_base: number | null
  entry: CountEntry | null
  version: number
  counted_by_email: string | null
  expected_qty: number | null
  flag: "variance" | "not_counted" | null
  item: EntryItem
}

type LineState = Pick<CountLineV2, "qty_base" | "entry" | "version" | "counted_by_email">

function groupByArea<T extends { area_name: string }>(rows: T[]) {
  const groups = new Map<string, T[]>()
  for (const r of rows) groups.set(r.area_name, [...(groups.get(r.area_name) ?? []), r])
  return [...groups.entries()]
}

export function CountSheetV2(props: {
  count: CountV2
  lines: CountLineV2[]
  categories: { id: number; name: string }[]
  canAdjust: boolean
  viewerEmail: string
}) {
  if (props.count.status === "submitted") return <FinalizedCount count={props.count} lines={props.lines} />
  return <DraftCountV2 {...props} />
}

function DraftCountV2({
  count,
  lines,
  categories,
  canAdjust,
  viewerEmail,
}: {
  count: CountV2
  lines: CountLineV2[]
  categories: { id: number; name: string }[]
  canAdjust: boolean
  viewerEmail: string
}) {
  const router = useRouter()
  const [state, setState] = useState<Record<string, LineState>>(() =>
    Object.fromEntries(
      lines.map((l) => [l.id, { qty_base: l.qty_base, entry: l.entry, version: l.version, counted_by_email: l.counted_by_email }]),
    ),
  )
  const [editing, setEditing] = useState<string | null>(null)
  const [savingId, setSavingId] = useState<string | null>(null)
  const [query, setQuery] = useState("")
  const [category, setCategory] = useState("")
  const [uncountedOnly, setUncountedOnly] = useState(false)
  const [cutoffOpen, setCutoffOpen] = useState(false)
  const [review, setReview] = useState<ReviewRow[] | null>(null)
  const [loadingReview, startReview] = useTransition()

  function openReview() {
    startReview(async () => {
      const result = await getCountReview(count.id)
      if (!result.ok) {
        toast.error(result.error ?? "Could not load the review.")
        return
      }
      setReview(result.rows ?? [])
    })
  }

  const counted = lines.filter((l) => state[l.id]?.qty_base !== null).length

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return lines.filter((l) => {
      if (uncountedOnly && state[l.id]?.qty_base !== null) return false
      if (category && String(l.category_id) !== category) return false
      if (!q) return true
      return `${l.brand} ${l.name} ${l.sku} ${l.barcode ?? ""}`.toLowerCase().includes(q)
    })
  }, [lines, query, category, uncountedOnly, state])

  async function save(line: CountLineV2, entry: CountEntry | null) {
    setSavingId(line.id)
    const result = await saveCountLineV2({ lineId: line.id, entry, expectedVersion: state[line.id].version })
    setSavingId(null)
    if (!result.ok) {
      toast.error(result.error ?? "Could not save that count.")
      if (result.conflict) router.refresh()
      return
    }
    setState((s) => ({
      ...s,
      [line.id]: { qty_base: result.qtyBase ?? null, entry, version: result.version ?? s[line.id].version + 1, counted_by_email: viewerEmail },
    }))
    const idx = visible.findIndex((l) => l.id === line.id)
    const next = visible.slice(idx + 1).find((l) => state[l.id]?.qty_base === null)
    setEditing(entry ? (next?.id ?? null) : null)
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-balance text-2xl font-semibold text-foreground">
              {count.location_name} {count.scope === "partial" ? "partial count" : "count"}
            </h1>
            <CountStatusBadge status={count.status} />
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 text-sm leading-relaxed text-muted-foreground">
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            Counting stock as of {formatDateTime(count.cutoff_at)}
            <button
              type="button"
              className="text-foreground underline underline-offset-4 hover:no-underline"
              onClick={() => setCutoffOpen(true)}
            >
              Change
            </button>
          </p>
        </div>
      </div>

      <div className="sticky top-0 z-10 -mx-4 flex flex-col gap-3 border-y border-border bg-background/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-lg sm:border">
        <div className="flex items-center gap-3">
          <div className="flex-1">
            <div className="mb-1 text-sm font-medium text-foreground">
              {counted} of {lines.length} counted
            </div>
            <div
              className="h-2 overflow-hidden rounded-full bg-muted"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={lines.length}
              aria-valuenow={counted}
              aria-label="Lines counted"
            >
              <div
                className="h-full bg-primary transition-all"
                style={{ width: `${lines.length ? (counted / lines.length) * 100 : 0}%` }}
              />
            </div>
          </div>
          <Button onClick={openReview} disabled={counted === 0 || savingId !== null || loadingReview}>
            {loadingReview ? "Checking…" : "Review"}
          </Button>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              type="search"
              placeholder="Find an item, SKU, or barcode"
              aria-label="Find an item"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="pl-8"
            />
          </div>
          <select
            aria-label="Category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="h-9 rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <div className="flex items-center gap-2">
            <Switch id="uncounted-only" checked={uncountedOnly} onCheckedChange={setUncountedOnly} />
            <Label htmlFor="uncounted-only" className="text-sm">
              Only uncounted
            </Label>
          </div>
        </div>
      </div>

      {visible.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          {uncountedOnly ? "Everything is counted. Review when you are ready." : "No items match."}
        </p>
      ) : (
        groupByArea(visible).map(([area, items]) => (
          <section key={area} aria-label={area}>
            <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              {area} <span className="font-normal">({items.length})</span>
            </h2>
            <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
              {items.map((line) => {
                const s = state[line.id]
                const isEditing = editing === line.id
                return (
                  <li key={line.id} className="flex flex-col gap-3 p-3">
                    <div className="flex items-center gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-card-foreground">{line.name}</p>
                        <p className="text-sm text-muted-foreground">
                          {line.brand} · <span className="font-mono text-xs">{line.sku}</span>
                        </p>
                      </div>
                      <div className="text-right text-sm">
                        {s.qty_base === null ? (
                          <span className="text-muted-foreground">Not counted</span>
                        ) : (
                          <>
                            <span className="font-medium tabular-nums text-foreground">
                              {formatBase(s.qty_base, line.item)}
                            </span>
                            {s.counted_by_email && s.counted_by_email !== viewerEmail ? (
                              <span className="block text-xs text-muted-foreground">by {s.counted_by_email}</span>
                            ) : null}
                          </>
                        )}
                      </div>
                      {!isEditing ? (
                        <Button
                          variant={s.qty_base === null ? "default" : "outline"}
                          size="sm"
                          className="h-11 min-w-16"
                          onClick={() => setEditing(line.id)}
                          aria-label={`${s.qty_base === null ? "Count" : "Edit"} ${line.name}`}
                        >
                          {s.qty_base === null ? "Count" : "Edit"}
                        </Button>
                      ) : null}
                    </div>
                    {isEditing ? (
                      <CountEntryForm
                        item={line.item}
                        initial={s.entry}
                        label={line.id}
                        saving={savingId === line.id}
                        onSave={(entry) => void save(line, entry)}
                        onCancel={() => setEditing(null)}
                      />
                    ) : null}
                  </li>
                )
              })}
            </ul>
          </section>
        ))
      )}

      <CutoffDialog count={count} open={cutoffOpen} onOpenChange={setCutoffOpen} />
      {review ? (
        <ReviewDialog
          count={count}
          lines={lines}
          rows={review}
          state={state}
          canAdjust={canAdjust}
          onClose={() => setReview(null)}
        />
      ) : null}
    </div>
  )
}

function toLocalInput(iso: string) {
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function CutoffDialog({
  count,
  open,
  onOpenChange,
}: {
  count: CountV2
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const router = useRouter()
  const [value, setValue] = useState(() => toLocalInput(count.cutoff_at))
  const [pending, startTransition] = useTransition()

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            startTransition(async () => {
              const result = await setCountCutoff({ countId: count.id, cutoff: new Date(value).toISOString() })
              if (!result.ok) {
                toast.error(result.error ?? "Could not change the cutoff.")
                return
              }
              onOpenChange(false)
              router.refresh()
            })
          }}
        >
          <DialogHeader>
            <DialogTitle>Count cutoff</DialogTitle>
            <DialogDescription>
              The moment this count represents. Deliveries, waste, and transfers recorded after it are kept separate so
              nothing is counted twice.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Label htmlFor="cutoff">Cutoff</Label>
            <Input
              id="cutoff"
              type="datetime-local"
              required
              value={value}
              max={toLocalInput(new Date().toISOString())}
              onChange={(e) => setValue(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function ReviewDialog({
  count,
  lines,
  rows,
  state,
  canAdjust,
  onClose,
}: {
  count: CountV2
  lines: CountLineV2[]
  rows: ReviewRow[]
  state: Record<string, LineState>
  canAdjust: boolean
  onClose: () => void
}) {
  const router = useRouter()
  const [note, setNote] = useState("")
  const [pending, startTransition] = useTransition()

  const byProduct = new Map(lines.map((l) => [l.product_id, l]))
  const uncounted = lines.filter((l) => state[l.id]?.qty_base === null)
  const uncountedAreas = [...new Set(uncounted.map((l) => l.area_name))]
  const flagged = rows.filter((r) => r.flagged)
  const blocked = flagged.length > 0 && !canAdjust
  const needsNote = flagged.length > 0 && note.trim() === ""

  function finalize() {
    startTransition(async () => {
      const result = await finalizeCountV2({ countId: count.id, note: note || null })
      if (!result.ok) {
        toast.error(result.error ?? "Could not finalize the count.")
        return
      }
      toast.success(
        result.adjustments
          ? `Count finalized. ${result.adjustments} stock adjustment${result.adjustments === 1 ? "" : "s"} recorded.`
          : "Count finalized. Stock already matched.",
      )
      onClose()
      router.refresh()
    })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Review count</DialogTitle>
          <DialogDescription>
            Finalizing sets stock to what you counted as of {formatDateTime(count.cutoff_at)}. Lines you didn&apos;t count
            are left alone, not set to zero.
          </DialogDescription>
        </DialogHeader>

        {uncounted.length > 0 ? (
          <div className="rounded-md border border-border p-3 text-sm">
            <p className="font-medium text-foreground">
              {uncounted.length} line{uncounted.length === 1 ? "" : "s"} not counted
            </p>
            <p className="mt-1 leading-relaxed text-muted-foreground">In {uncountedAreas.join(", ")}</p>
          </div>
        ) : null}

        {flagged.length === 0 ? (
          <p className="text-sm text-muted-foreground">No large differences from expected stock.</p>
        ) : (
          <div className="flex flex-col gap-2">
            <p className="flex items-center gap-2 text-sm font-medium text-foreground">
              <AlertTriangle className="h-4 w-4 text-destructive" aria-hidden="true" />
              {flagged.length} large difference{flagged.length === 1 ? "" : "s"}
            </p>
            <ul className="max-h-64 divide-y divide-border overflow-y-auto rounded-md border border-border text-sm">
              {flagged.map((r) => {
                const line = byProduct.get(r.product_id)
                if (!line) return null
                return (
                  <li key={r.product_id} className="flex flex-col gap-0.5 px-3 py-2">
                    <span className="font-medium text-foreground">{line.name}</span>
                    <span className="tabular-nums text-muted-foreground">
                      Counted {formatBase(r.counted ?? 0, line.item)} · expected {formatBase(r.expected ?? 0, line.item)} ·{" "}
                      <span className={cn((r.variance ?? 0) < 0 ? "text-destructive" : "text-foreground")}>
                        {(r.variance ?? 0) > 0 ? "+" : ""}
                        {formatBase(r.variance ?? 0, line.item)}
                      </span>
                    </span>
                  </li>
                )
              })}
            </ul>
          </div>
        )}

        <div className="flex flex-col gap-2">
          <Label htmlFor="finalize-note">
            Note{flagged.length > 0 ? " (required for flagged differences)" : " (optional)"}
          </Label>
          <Textarea
            id="finalize-note"
            rows={3}
            maxLength={1000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Broken case in the walk-in, bottles moved between sites, anything that explains a difference."
          />
        </div>

        {blocked ? (
          <p role="alert" className="text-sm leading-relaxed text-destructive">
            An inventory manager needs to finalize a count with large differences. Your counts are saved.
          </p>
        ) : null}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Keep counting
          </Button>
          <Button onClick={finalize} disabled={pending || blocked || needsNote}>
            {pending ? "Finalizing…" : "Finalize count"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function FinalizedCount({ count, lines }: { count: CountV2; lines: CountLineV2[] }) {
  const flaggedCount = lines.filter((l) => l.flag === "variance").length
  const notCounted = lines.filter((l) => l.flag === "not_counted").length
  return (
    <div className="flex flex-col gap-6">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-balance text-2xl font-semibold text-foreground">
            {count.location_name} {count.scope === "partial" ? "partial count" : "count"}
          </h1>
          <CountStatusBadge status={count.status} />
        </div>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
          Stock as of {formatDateTime(count.cutoff_at)} · finalized {formatDateTime(count.submitted_at)}
          {count.submitted_by_email ? ` by ${count.submitted_by_email}` : null}
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          {flaggedCount} flagged · {notCounted} not counted
        </p>
        {count.notes ? <p className="mt-2 text-sm leading-relaxed text-foreground">{count.notes}</p> : null}
      </div>

      {groupByArea(lines).map(([area, items]) => (
        <section key={area} aria-label={area}>
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">{area}</h2>
          <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card text-sm">
            {items.map((l) => (
              <li key={l.id} className="flex items-center gap-3 p-3">
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-card-foreground">{l.name}</p>
                  <p className="text-muted-foreground">{l.brand}</p>
                </div>
                <div className="text-right tabular-nums">
                  {l.qty_base === null ? (
                    <span className="text-muted-foreground">Not counted</span>
                  ) : (
                    <>
                      <span className="font-medium text-foreground">{formatBase(l.qty_base, l.item)}</span>
                      {l.expected_qty !== null ? (
                        <span className="block text-xs text-muted-foreground">
                          expected {formatBase(l.expected_qty, l.item)}
                        </span>
                      ) : null}
                    </>
                  )}
                </div>
                {l.flag === "variance" ? (
                  <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" aria-label="Large difference" />
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
