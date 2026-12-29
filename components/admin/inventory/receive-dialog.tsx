"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Plus, X } from "lucide-react"
import { recordReceipt } from "@/app/admin/inventory/order-actions"
import type { PoLine, PoProduct } from "@/components/admin/inventory/supplier-order-view"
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { formatNumber } from "@/lib/inventory/format"

type Condition = "usable" | "damaged" | "quarantined"

interface Row {
  key: string
  lineId: string | null
  productId: string
  label: string
  unitKey: string
  qty: string
  cost: string
  condition: Condition
  areaId: string
  expiresOn: string
  perishable: boolean
}

function toLocalInput(d: Date) {
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const BASE_UNIT = "base"
const NO_AREA = "none"
const NO_LINE = "none"

function unitOptions(product: PoProduct | undefined, line: PoLine | undefined) {
  const opts = (product?.units ?? []).map((u) => ({ key: u.id, name: u.name, factor: u.factor }))
  if (line && !opts.some((o) => Math.abs(o.factor - line.factor) < 1e-9) && line.factor !== 1) {
    opts.unshift({ key: `line-${line.id}`, name: line.unit_name, factor: line.factor })
  }
  opts.push({ key: BASE_UNIT, name: product?.base_unit ?? line?.base_unit ?? "each", factor: 1 })
  return opts
}

function initialRows(lines: PoLine[]): Row[] {
  return lines
    .filter((l) => l.outstanding_base > 0)
    .map((l) => ({
      key: l.id,
      lineId: l.id,
      productId: l.product_id,
      label: l.label,
      unitKey: l.unit_id ?? (l.factor === 1 ? BASE_UNIT : `line-${l.id}`),
      qty: String(Number((l.outstanding_base / l.factor).toFixed(2))),
      cost: l.est_unit_cost == null ? "" : String(l.est_unit_cost),
      condition: "usable",
      areaId: NO_AREA,
      expiresOn: "",
      perishable: l.is_perishable,
    }))
}

export function ReceiveDialog({
  poId,
  lines,
  products,
  areas,
}: {
  poId: string
  lines: PoLine[]
  products: PoProduct[]
  areas: { id: string; name: string }[]
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [isPending, startTransition] = useTransition()
  const [rows, setRows] = useState<Row[]>(() => initialRows(lines))
  const [notes, setNotes] = useState("")
  const [arrivedAt, setArrivedAt] = useState(() => toLocalInput(new Date()))
  const [key, setKey] = useState(() => crypto.randomUUID())
  const productById = new Map(products.map((p) => [p.id, p]))
  const lineById = new Map(lines.map((l) => [l.id, l]))

  function reset() {
    setRows(initialRows(lines))
    setNotes("")
    setArrivedAt(toLocalInput(new Date()))
    setKey(crypto.randomUUID())
  }

  function update(rowKey: string, patch: Partial<Row>) {
    setRows((rs) => rs.map((r) => (r.key === rowKey ? { ...r, ...patch } : r)))
  }

  function addRow() {
    setRows((rs) => [
      ...rs,
      {
        key: crypto.randomUUID(),
        lineId: null,
        productId: "",
        label: "",
        unitKey: BASE_UNIT,
        qty: "",
        cost: "",
        condition: "usable",
        areaId: NO_AREA,
        expiresOn: "",
        perishable: false,
      },
    ])
  }

  function submit() {
    const payload: {
      lineId: string | null
      productId: string
      qtyBase: number
      condition: Condition
      unitCost: number | null
      isSubstitute: boolean
      areaId: string | null
      expiresOn: string | null
      notes: null
    }[] = []
    for (const r of rows) {
      const qty = Number(r.qty)
      if (!r.qty.trim() || qty === 0) continue
      if (!r.productId) return toast.error("Choose an item for every added row.")
      if (!Number.isFinite(qty) || qty < 0) return toast.error(`Enter a valid quantity for ${r.label || "each item"}.`)
      const product = productById.get(r.productId)
      const line = r.lineId ? lineById.get(r.lineId) : undefined
      const unit = unitOptions(product, line).find((u) => u.key === r.unitKey) ?? { factor: 1 }
      const cost = r.cost.trim() ? Number(r.cost) : null
      if (cost != null && (!Number.isFinite(cost) || cost < 0)) return toast.error(`Enter a valid price for ${r.label}.`)
      payload.push({
        lineId: r.lineId,
        productId: r.productId,
        qtyBase: qty * unit.factor,
        condition: r.condition,
        unitCost: cost == null ? null : cost / unit.factor,
        isSubstitute: Boolean(line && line.product_id !== r.productId),
        areaId: r.areaId === NO_AREA ? null : r.areaId,
        expiresOn: r.expiresOn || null,
        notes: null,
      })
    }
    if (payload.length === 0) return toast.error("Enter at least one received quantity.")
    const arrived = new Date(arrivedAt)
    if (Number.isNaN(arrived.getTime())) return toast.error("Enter when the delivery arrived.")
    if (arrived.getTime() > Date.now() + 5 * 60_000) return toast.error("Arrival time can't be in the future.")
    startTransition(async () => {
      const result = await recordReceipt({
        poId,
        idempotencyKey: key,
        notes,
        receivedAt: arrived.toISOString(),
        lines: payload,
      })
      if (!result.ok) return void toast.error(result.error ?? "Could not record the receipt.")
      toast.success("Receipt recorded")
      setOpen(false)
      router.refresh()
    })
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) reset()
        setOpen(next)
      }}
    >
      <DialogTrigger asChild>
        <Button>Receive items</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Receive items</DialogTitle>
          <DialogDescription>
            Enter what actually arrived. Leave a quantity blank to skip it. Prices are per unit shown, as invoiced.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          {rows.map((r) => {
            const line = r.lineId ? lineById.get(r.lineId) : undefined
            const product = productById.get(r.productId)
            const units = unitOptions(product, line)
            const isExtra = !lineById.has(r.key)
            const id = (field: string) => `rcv-${r.key}-${field}`
            return (
              <fieldset key={r.key} className="flex flex-col gap-3 rounded-md border border-border p-3">
                <legend className="px-1 text-sm font-medium text-foreground">
                  {isExtra ? "Extra or substitute item" : r.label}
                </legend>
                {line ? (
                  <p className="text-xs text-muted-foreground">
                    Outstanding {formatNumber(line.outstanding_base / line.factor)} {line.unit_name}
                  </p>
                ) : null}

                {isExtra ? (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor={id("product")}>Item received</Label>
                      <Select
                        value={r.productId}
                        onValueChange={(v) => {
                          const p = productById.get(v)
                          update(r.key, {
                            productId: v,
                            label: p?.label ?? "",
                            perishable: p?.is_perishable ?? false,
                            unitKey: p?.units.find((u) => u.is_purchase_unit)?.id ?? BASE_UNIT,
                          })
                        }}
                      >
                        <SelectTrigger id={id("product")}>
                          <SelectValue placeholder="Choose an item" />
                        </SelectTrigger>
                        <SelectContent>
                          {products.map((p) => (
                            <SelectItem key={p.id} value={p.id}>
                              {p.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor={id("line")}>In place of</Label>
                      <Select
                        value={r.lineId ?? NO_LINE}
                        onValueChange={(v) => update(r.key, { lineId: v === NO_LINE ? null : v })}
                      >
                        <SelectTrigger id={id("line")}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={NO_LINE}>Nothing (extra item)</SelectItem>
                          {lines.map((l) => (
                            <SelectItem key={l.id} value={l.id}>
                              {l.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                ) : null}

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor={id("qty")}>Quantity</Label>
                    <Input
                      id={id("qty")}
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step="any"
                      value={r.qty}
                      onChange={(e) => update(r.key, { qty: e.target.value })}
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor={id("unit")}>Unit</Label>
                    <Select value={r.unitKey} onValueChange={(v) => update(r.key, { unitKey: v })}>
                      <SelectTrigger id={id("unit")}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {units.map((u) => (
                          <SelectItem key={u.key} value={u.key}>
                            {u.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor={id("cost")}>Price per unit</Label>
                    <Input
                      id={id("cost")}
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step="0.01"
                      placeholder="0.00"
                      value={r.cost}
                      onChange={(e) => update(r.key, { cost: e.target.value })}
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor={id("condition")}>Condition</Label>
                    <Select value={r.condition} onValueChange={(v) => update(r.key, { condition: v as Condition })}>
                      <SelectTrigger id={id("condition")}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="usable">Good</SelectItem>
                        <SelectItem value="damaged">Damaged</SelectItem>
                        <SelectItem value="quarantined">Hold for review</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  {areas.length > 0 ? (
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor={id("area")}>Put away in</Label>
                      <Select value={r.areaId} onValueChange={(v) => update(r.key, { areaId: v })}>
                        <SelectTrigger id={id("area")}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={NO_AREA}>No area</SelectItem>
                          {areas.map((a) => (
                            <SelectItem key={a.id} value={a.id}>
                              {a.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  ) : null}
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor={id("expires")}>Expires{r.perishable ? "" : " (optional)"}</Label>
                    <Input
                      id={id("expires")}
                      type="date"
                      value={r.expiresOn}
                      onChange={(e) => update(r.key, { expiresOn: e.target.value })}
                    />
                  </div>
                </div>
                {isExtra ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="w-fit"
                    onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
                  >
                    <X className="size-4" aria-hidden="true" />
                    Remove row
                  </Button>
                ) : null}
              </fieldset>
            )
          })}

          <Button variant="outline" className="w-fit" onClick={addRow}>
            <Plus className="size-4" aria-hidden="true" />
            Add extra or substitute item
          </Button>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="receipt-arrived">Arrived</Label>
            <Input
              id="receipt-arrived"
              type="datetime-local"
              required
              value={arrivedAt}
              max={toLocalInput(new Date())}
              onChange={(e) => setArrivedAt(e.target.value)}
              className="sm:max-w-64"
              aria-describedby="receipt-arrived-help"
            />
            <p id="receipt-arrived-help" className="text-xs leading-relaxed text-muted-foreground">
              When it actually came in. If it arrived before a count, the count already includes it and stock won&apos;t
              double up.
            </p>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="receipt-notes">Notes</Label>
            <Textarea id="receipt-notes" maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={isPending}>
            {isPending ? "Saving…" : "Record receipt"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
