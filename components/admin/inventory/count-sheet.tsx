"use client"

import { useMemo, useRef, useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { AlertCircle, Check, Loader2, Minus, Plus, Search } from "lucide-react"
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { CountStatusBadge, ProductStatusBadge } from "./status-badge"
import { discardCount, saveCountLine, submitCount, updateCountDetails } from "@/app/admin/inventory/actions"
import {
  formatCases,
  formatCountDate,
  formatDateTime,
  groupBy,
  reorderNeed,
  type CountStatus,
} from "@/lib/inventory/format"
import { cn } from "@/lib/utils"

export interface CountSheetCount {
  id: string
  status: CountStatus
  count_date: string
  notes: string | null
  source: string
  location_name: string
  created_by_email: string | null
  submitted_at: string | null
  submitted_by_email: string | null
  previous_count_date: string | null
  order: { id: string; order_number: number } | null
}

export interface CountLine {
  id: string
  product_id: string
  sku: string
  brand: string
  product_name: string
  container_size: string
  units_per_case: number
  vendor: string
  category: string
  product_status: string
  par_level: number
  on_hand: number | null
  on_order: number
  last_on_hand: number | null
}

type SaveState = "idle" | "saving" | "saved" | "error"

export function CountSheet({ count, lines }: { count: CountSheetCount; lines: CountLine[] }) {
  if (count.status === "submitted") return <SubmittedCount count={count} lines={lines} />
  return <DraftCount count={count} lines={lines} />
}

function DraftCount({ count, lines }: { count: CountSheetCount; lines: CountLine[] }) {
  const router = useRouter()
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(lines.map((l) => [l.id, l.on_hand === null ? "" : String(l.on_hand)])),
  )
  const [saved, setSaved] = useState<Record<string, number | null>>(() =>
    Object.fromEntries(lines.map((l) => [l.id, l.on_hand])),
  )
  const [saveState, setSaveState] = useState<Record<string, SaveState>>({})
  const [query, setQuery] = useState("")
  const [uncountedOnly, setUncountedOnly] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [discardOpen, setDiscardOpen] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [pending, startTransition] = useTransition()
  const inputRefs = useRef<Map<string, HTMLInputElement>>(new Map())

  const countedCount = lines.filter((l) => saved[l.id] !== null && saved[l.id] !== undefined).length
  const allCounted = countedCount === lines.length && lines.length > 0
  const anySaving = Object.values(saveState).includes("saving")

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return lines.filter((l) => {
      if (uncountedOnly && saved[l.id] !== null) return false
      if (!q) return true
      return `${l.brand} ${l.product_name} ${l.sku} ${l.vendor}`.toLowerCase().includes(q)
    })
  }, [lines, query, uncountedOnly, saved])
  const visibleOrder = visible.map((l) => l.id)
  const groups = groupBy(visible, (l) => l.category)

  const reorderPreview = lines
    .map((l) => ({ line: l, need: reorderNeed({ ...l, on_hand: saved[l.id] ?? null }) }))
    .filter((r) => r.need > 0)

  async function commit(lineId: string, raw: string) {
    const trimmed = raw.trim()
    const next = trimmed === "" ? null : Number(trimmed)
    if (next !== null && (!Number.isInteger(next) || next < 0 || next > 100000)) {
      setSaveState((s) => ({ ...s, [lineId]: "error" }))
      toast.error("Counts must be whole numbers of 0 or more.")
      return
    }
    if (next === saved[lineId]) return
    setSaveState((s) => ({ ...s, [lineId]: "saving" }))
    const result = await saveCountLine(lineId, next)
    if (!result?.ok) {
      setSaveState((s) => ({ ...s, [lineId]: "error" }))
      toast.error(result?.error ?? "Could not save that count.")
      return
    }
    setSaved((s) => ({ ...s, [lineId]: next }))
    setSaveState((s) => ({ ...s, [lineId]: "saved" }))
  }

  function step(lineId: string, delta: number) {
    const current = Number(values[lineId] || saved[lineId] || 0)
    const next = String(Math.max(0, current + delta))
    setValues((v) => ({ ...v, [lineId]: next }))
    void commit(lineId, next)
  }

  function focusNext(lineId: string) {
    const idx = visibleOrder.indexOf(lineId)
    const nextId = visibleOrder[idx + 1]
    if (nextId) inputRefs.current.get(nextId)?.focus()
    else inputRefs.current.get(lineId)?.blur()
  }

  function handleSubmit() {
    startTransition(async () => {
      const result = await submitCount(count.id)
      if (!result?.ok) {
        toast.error(result?.error ?? "Could not submit the count.")
        return
      }
      toast.success("Inventory submitted. Order sheet created.")
      router.push(result.id ? `/admin/inventory/orders/${result.id}` : "/admin/inventory/orders")
    })
  }

  function handleDiscard() {
    startTransition(async () => {
      const result = await discardCount(count.id)
      if (!result?.ok) {
        toast.error(result?.error ?? "Could not discard the count.")
        return
      }
      router.push("/admin/inventory")
    })
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-balance text-2xl font-semibold text-foreground">
              {count.location_name} count
            </h1>
            <CountStatusBadge status={count.status} />
          </div>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            {formatCountDate(count.count_date)} · started by {count.created_by_email ?? "—"}
            {count.previous_count_date ? ` · comparing to ${formatCountDate(count.previous_count_date)}` : null}
          </p>
          {count.notes ? <p className="mt-2 text-sm leading-relaxed text-foreground">{count.notes}</p> : null}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => setDetailsOpen(true)}>
            Edit date &amp; notes
          </Button>
          <Button variant="ghost" size="sm" className="text-destructive" onClick={() => setDiscardOpen(true)}>
            Discard
          </Button>
        </div>
      </div>

      <div className="sticky top-0 z-10 -mx-4 flex flex-col gap-3 border-y border-border bg-background/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-lg sm:border">
        <div className="flex items-center gap-3">
          <div className="flex-1">
            <div className="mb-1 flex justify-between text-sm">
              <span className="font-medium text-foreground">
                {countedCount} of {lines.length} counted
              </span>
              {anySaving ? (
                <span className="flex items-center gap-1 text-muted-foreground">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> Saving
                </span>
              ) : (
                <span className="text-muted-foreground">Saves automatically</span>
              )}
            </div>
            <div
              className="h-2 overflow-hidden rounded-full bg-muted"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={lines.length}
              aria-valuenow={countedCount}
              aria-label="Items counted"
            >
              <div
                className="h-full bg-primary transition-all"
                style={{ width: `${lines.length ? (countedCount / lines.length) * 100 : 0}%` }}
              />
            </div>
          </div>
          <Button onClick={() => setConfirmOpen(true)} disabled={!allCounted || anySaving || pending}>
            Submit
          </Button>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              type="search"
              placeholder="Find a product"
              aria-label="Find a product"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="pl-8"
            />
          </div>
          <div className="flex items-center gap-2">
            <Switch id="uncounted-only" checked={uncountedOnly} onCheckedChange={setUncountedOnly} />
            <Label htmlFor="uncounted-only" className="text-sm">
              Only uncounted
            </Label>
          </div>
        </div>
      </div>

      {groups.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          {uncountedOnly ? "Everything is counted. Submit when you are ready." : "No products match that search."}
        </p>
      ) : (
        groups.map(([category, items]) => (
          <section key={category} aria-labelledby={`cat-${category}`}>
            <h2 id={`cat-${category}`} className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              {category} <span className="font-normal">({items.length})</span>
            </h2>
            <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
              {items.map((line) => {
                const state = saveState[line.id] ?? (saved[line.id] !== null ? "saved" : "idle")
                const inputId = `count-${line.id}`
                return (
                  <li key={line.id} className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:gap-4">
                    <div className="min-w-0 flex-1">
                      <label htmlFor={inputId} className="block font-medium text-card-foreground">
                        {line.product_name}
                      </label>
                      <p className="text-sm text-muted-foreground">
                        {line.brand} · {line.container_size}
                        {line.units_per_case > 1 ? ` · ${line.units_per_case}/case` : null}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                        <span className="font-mono">{line.sku}</span>
                        <span>Par {line.par_level}</span>
                        <span>Last {line.last_on_hand ?? "—"}</span>
                        {line.on_order > 0 ? <span className="text-foreground">On order {line.on_order}</span> : null}
                        {line.product_status !== "carry" ? <ProductStatusBadge status={line.product_status} /> : null}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        className="h-11 w-11 shrink-0"
                        aria-label={`Decrease ${line.product_name}`}
                        onClick={() => step(line.id, -1)}
                      >
                        <Minus className="h-4 w-4" aria-hidden="true" />
                      </Button>
                      <Input
                        id={inputId}
                        ref={(el) => {
                          if (el) inputRefs.current.set(line.id, el)
                          else inputRefs.current.delete(line.id)
                        }}
                        type="number"
                        inputMode="numeric"
                        min={0}
                        step={1}
                        placeholder="—"
                        enterKeyHint="next"
                        value={values[line.id] ?? ""}
                        onChange={(e) => setValues((v) => ({ ...v, [line.id]: e.target.value }))}
                        onFocus={(e) => e.currentTarget.select()}
                        onBlur={(e) => void commit(line.id, e.currentTarget.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                            e.preventDefault()
                            focusNext(line.id)
                          }
                        }}
                        aria-invalid={state === "error" || undefined}
                        className={cn(
                          "h-11 w-20 text-center text-lg tabular-nums",
                          state === "error" && "border-destructive",
                        )}
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        className="h-11 w-11 shrink-0"
                        aria-label={`Increase ${line.product_name}`}
                        onClick={() => step(line.id, 1)}
                      >
                        <Plus className="h-4 w-4" aria-hidden="true" />
                      </Button>
                      <span className="flex w-5 justify-center" aria-live="polite">
                        {state === "saving" ? (
                          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Saving" />
                        ) : state === "saved" ? (
                          <Check className="h-4 w-4 text-primary" aria-label="Saved" />
                        ) : state === "error" ? (
                          <AlertCircle className="h-4 w-4 text-destructive" aria-label="Not saved" />
                        ) : null}
                      </span>
                    </div>
                  </li>
                )
              })}
            </ul>
          </section>
        ))
      )}

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Submit this inventory?</DialogTitle>
            <DialogDescription>
              Counts lock once submitted. An order sheet will be created for{" "}
              {reorderPreview.length === 0
                ? "the location (nothing is currently below par)"
                : `${reorderPreview.length} item${reorderPreview.length === 1 ? "" : "s"} below par`}
              .
            </DialogDescription>
          </DialogHeader>
          {reorderPreview.length > 0 ? (
            <ul className="max-h-64 divide-y divide-border overflow-y-auto rounded-md border border-border text-sm">
              {reorderPreview.map(({ line, need }) => (
                <li key={line.id} className="flex justify-between gap-3 px-3 py-2">
                  <span className="min-w-0 truncate">
                    {line.brand} {line.product_name}
                  </span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {need} ea · {Math.ceil(need / line.units_per_case)} cs
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOpen(false)}>
              Keep counting
            </Button>
            <Button onClick={handleSubmit} disabled={pending}>
              {pending ? "Submitting…" : "Submit inventory"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={discardOpen} onOpenChange={setDiscardOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Discard this count?</DialogTitle>
            <DialogDescription>
              All {countedCount} entered counts will be deleted. This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDiscardOpen(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleDiscard} disabled={pending}>
              Discard count
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <CountDetailsDialog count={count} open={detailsOpen} onOpenChange={setDetailsOpen} />
    </div>
  )
}

function CountDetailsDialog({
  count,
  open,
  onOpenChange,
}: {
  count: CountSheetCount
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const router = useRouter()
  const [date, setDate] = useState(count.count_date)
  const [notes, setNotes] = useState(count.notes ?? "")
  const [pending, startTransition] = useTransition()

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            startTransition(async () => {
              const result = await updateCountDetails({ countId: count.id, countDate: date, notes })
              if (!result?.ok) {
                toast.error(result?.error ?? "Could not save.")
                return
              }
              onOpenChange(false)
              router.refresh()
            })
          }}
        >
          <DialogHeader>
            <DialogTitle>Count details</DialogTitle>
            <DialogDescription>The date this inventory represents, plus any notes for ordering.</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Label htmlFor="count-date">Count date</Label>
            <Input id="count-date" type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="count-notes">Notes</Label>
            <Textarea
              id="count-notes"
              rows={4}
              maxLength={2000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Broken bottles, items moved to the walk-in, anything ordering should know."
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

function SubmittedCount({ count, lines }: { count: CountSheetCount; lines: CountLine[] }) {
  const groups = groupBy(lines, (l) => l.category)
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-balance text-2xl font-semibold text-foreground">
              {count.location_name} · {formatCountDate(count.count_date)}
            </h1>
            <CountStatusBadge status={count.status} />
          </div>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            Submitted {formatDateTime(count.submitted_at)}
            {count.submitted_by_email ? ` by ${count.submitted_by_email}` : null}
            {count.source === "spreadsheet_import" ? " · imported from spreadsheet" : null}
          </p>
          {count.notes ? <p className="mt-2 text-sm leading-relaxed text-foreground">{count.notes}</p> : null}
        </div>
        {count.order ? (
          <Button asChild>
            <Link href={`/admin/inventory/orders/${count.order.id}`}>View order #{count.order.order_number}</Link>
          </Button>
        ) : null}
      </div>

      <div className="overflow-x-auto rounded-lg border border-border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Product</TableHead>
              <TableHead className="text-right">Par</TableHead>
              <TableHead className="text-right">On hand</TableHead>
              <TableHead className="text-right">On order</TableHead>
              <TableHead className="text-right">Reorder</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {groups.map(([category, items]) => (
              <CategoryRows key={category} category={category} items={items} />
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}

function CategoryRows({ category, items }: { category: string; items: CountLine[] }) {
  return (
    <>
      <TableRow className="bg-muted/50 hover:bg-muted/50">
        <TableCell colSpan={5} className="py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {category}
        </TableCell>
      </TableRow>
      {items.map((line) => {
        const need = reorderNeed(line)
        return (
          <TableRow key={line.id}>
            <TableCell>
              <span className="font-medium text-foreground">{line.product_name}</span>
              <span className="block text-xs text-muted-foreground">
                {line.brand} · {line.container_size} · <span className="font-mono">{line.sku}</span>
              </span>
            </TableCell>
            <TableCell className="text-right tabular-nums">{line.par_level}</TableCell>
            <TableCell className="text-right tabular-nums">{line.on_hand ?? "—"}</TableCell>
            <TableCell className="text-right tabular-nums">{line.on_order}</TableCell>
            <TableCell className="whitespace-nowrap text-right tabular-nums">
              {need > 0 ? (
                <span className="font-medium text-foreground">
                  {need} ea
                  <span className="block text-xs font-normal text-muted-foreground">
                    {formatCases(Math.ceil(need / line.units_per_case) * line.units_per_case, line.units_per_case)}
                  </span>
                </span>
              ) : (
                <span className="text-muted-foreground">—</span>
              )}
            </TableCell>
          </TableRow>
        )
      })}
    </>
  )
}
