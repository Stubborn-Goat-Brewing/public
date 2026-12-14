"use client"

import { useMemo, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { AlertTriangle, Check, ExternalLink, Loader2, Plus, RotateCcw, Sparkles, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import {
  approveInvoice,
  deleteInvoice,
  reopenInvoice,
  saveInvoiceReview,
} from "@/app/admin/inventory/invoice-actions"
import {
  INVOICE_LINE_TYPES,
  INVOICE_LINE_TYPE_LABEL,
  costPerEach,
  formatMoney,
  pctChange,
  type InvoiceLine,
  type InvoiceLineType,
  type InvoiceStatus,
} from "@/lib/inventory/invoices"
import { formatCountDate } from "@/lib/inventory/format"
import { cn } from "@/lib/utils"

export interface ProductOption {
  id: string
  label: string
  units_per_case: number
  fromVendor: boolean
  discontinued: boolean
  vendor_item_code: string | null
}

export interface ReviewInvoice {
  id: string
  status: InvoiceStatus
  invoice_number: string | null
  invoice_date: string | null
  subtotal: number | null
  tax: number | null
  deposits: number | null
  discounts: number | null
  total: number | null
  notes: string | null
  extraction_error: string | null
  purchase_order_id: string | null
}

type LastPrice = { unit: "case" | "each"; unit_price: number; cost_per_each: number; invoice_date: string }

type DraftLine = {
  key: string
  line_type: InvoiceLineType
  vendor_item_code: string
  description: string
  quantity: string
  unit: "case" | "each" | ""
  unit_price: string
  extended_price: string
  product_id: string
  match_source: "code" | "ai" | "manual" | null
}

type HeaderKey = "subtotal" | "tax" | "deposits" | "discounts" | "total"
const HEADER_MONEY: { key: HeaderKey; label: string }[] = [
  { key: "subtotal", label: "Subtotal" },
  { key: "tax", label: "Tax" },
  { key: "deposits", label: "Deposits" },
  { key: "discounts", label: "Discounts" },
  { key: "total", label: "Total" },
]

const str = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(n))
const toNum = (s: string): number | null => {
  const cleaned = s.replace(/[$,\s]/g, "")
  if (cleaned === "") return null
  const n = Number(cleaned)
  return Number.isFinite(n) ? n : Number.NaN
}

const SELECT_CLASS =
  "h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"

function toDraft(line: InvoiceLine, index: number): DraftLine {
  return {
    key: line.id ?? `new-${index}`,
    line_type: line.line_type,
    vendor_item_code: line.vendor_item_code ?? "",
    description: line.description,
    quantity: str(line.quantity),
    unit: line.unit ?? "",
    unit_price: str(line.unit_price),
    extended_price: str(line.extended_price),
    product_id: line.product_id ?? "",
    match_source: line.match_source,
  }
}

export function InvoiceReview({
  invoice,
  lines,
  products,
  lastPrice,
  received,
  pdfUrl,
  fileName,
}: {
  invoice: ReviewInvoice
  lines: InvoiceLine[]
  products: ProductOption[]
  lastPrice: Record<string, LastPrice>
  received: Record<string, { received_qty: number | null; ordered_qty: number | null }>
  pdfUrl: string | null
  fileName: string
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [rereading, setRereading] = useState(false)
  const editable = invoice.status === "needs_review" || invoice.status === "failed"
  const stillReading = invoice.status === "uploading" || invoice.status === "extracting"

  const [header, setHeader] = useState({
    invoice_number: invoice.invoice_number ?? "",
    invoice_date: invoice.invoice_date ?? "",
    notes: invoice.notes ?? "",
    ...Object.fromEntries(HEADER_MONEY.map(({ key }) => [key, str(invoice[key])])),
  } as Record<"invoice_number" | "invoice_date" | "notes" | HeaderKey, string>)
  const [draft, setDraft] = useState<DraftLine[]>(() => lines.map(toDraft))
  const [dirty, setDirty] = useState(false)

  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products])
  const vendorProducts = products.filter((p) => p.fromVendor)
  const otherProducts = products.filter((p) => !p.fromVendor)

  function updateLine(key: string, patch: Partial<DraftLine>) {
    setDraft((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)))
    setDirty(true)
  }

  function addLine() {
    setDraft((prev) => [
      ...prev,
      {
        key: `new-${crypto.randomUUID()}`,
        line_type: "product",
        vendor_item_code: "",
        description: "",
        quantity: "",
        unit: "case",
        unit_price: "",
        extended_price: "",
        product_id: "",
        match_source: null,
      },
    ])
    setDirty(true)
  }

  const linesTotal = draft.reduce((sum, l) => sum + (toNum(l.extended_price) || 0), 0)
  const hasDepositLines = draft.some((l) => l.line_type === "deposit")
  const tax = toNum(header.tax) || 0
  const deposits = hasDepositLines ? 0 : toNum(header.deposits) || 0
  const expectedTotal = linesTotal + tax + deposits
  const total = toNum(header.total)
  const totalDiff = total === null || Number.isNaN(total) ? null : total - expectedTotal
  const unmatched = draft.filter((l) => l.line_type === "product" && !l.product_id).length

  function buildPayload() {
    const parsedLines = draft.map((l) => ({
      line_type: l.line_type,
      vendor_item_code: l.vendor_item_code.trim() || null,
      description: l.description.trim(),
      quantity: toNum(l.quantity),
      unit: l.unit || null,
      unit_price: toNum(l.unit_price),
      extended_price: toNum(l.extended_price),
      product_id: l.line_type === "product" ? l.product_id || null : null,
      match_source: l.match_source,
    }))
    const headerMoney = Object.fromEntries(HEADER_MONEY.map(({ key }) => [key, toNum(header[key])]))
    const bad =
      parsedLines.some((l) => [l.quantity, l.unit_price, l.extended_price].some((v) => Number.isNaN(v))) ||
      Object.values(headerMoney).some((v) => Number.isNaN(v))
    if (bad) return null
    return {
      invoiceId: invoice.id,
      header: {
        invoice_number: header.invoice_number.trim() || null,
        invoice_date: header.invoice_date || null,
        notes: header.notes.trim() || null,
        ...headerMoney,
      },
      lines: parsedLines,
    }
  }

  function save(thenApprove: boolean) {
    const payload = buildPayload()
    if (!payload) return toast.error("Some amounts aren't valid numbers.")
    startTransition(async () => {
      const saved = await saveInvoiceReview(payload)
      if (!saved?.ok) {
        toast.error(saved?.error ?? "Couldn't save.")
        return
      }
      setDirty(false)
      if (!thenApprove) {
        toast.success("Saved.")
        router.refresh()
        return
      }
      const approved = await approveInvoice(invoice.id)
      if (!approved?.ok) toast.error(approved?.error ?? "Couldn't approve.")
      else toast.success("Approved. Prices were added to each product's history.")
      router.refresh()
    })
  }

  async function reread() {
    setRereading(true)
    try {
      const response = await fetch(`/admin/inventory/invoices/${invoice.id}/extract`, { method: "POST" })
      const body = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null
      if (body?.ok) toast.success("Invoice re-read.")
      else toast.error(body?.error ?? "Couldn't read the invoice.")
    } catch {
      toast.error("Reading the invoice timed out. Try again.")
    }
    setRereading(false)
    router.refresh()
  }

  function reopen() {
    startTransition(async () => {
      const result = await reopenInvoice(invoice.id)
      if (!result?.ok) toast.error(result?.error ?? "Couldn't reopen.")
      else toast.success("Reopened. Its prices were removed from history until you approve it again.")
      router.refresh()
    })
  }

  function remove() {
    startTransition(async () => {
      const result = await deleteInvoice(invoice.id)
      if (!result?.ok) return void toast.error(result?.error ?? "Couldn't delete.")
      toast.success("Invoice deleted.")
      router.push(invoice.purchase_order_id ? `/admin/inventory/orders/${invoice.purchase_order_id}` : "/admin/inventory/invoices")
    })
  }

  const busy = pending || rereading

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <section aria-label="Invoice PDF" className="flex flex-col gap-2 xl:sticky xl:top-4 xl:self-start">
        <div className="flex items-center justify-between gap-2">
          <p className="truncate text-sm text-muted-foreground">{fileName}</p>
          {pdfUrl ? (
            <Button asChild size="sm" variant="outline">
              <a href={pdfUrl} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="mr-1.5 h-4 w-4" aria-hidden="true" />
                Open PDF
              </a>
            </Button>
          ) : null}
        </div>
        {pdfUrl ? (
          <iframe
            src={pdfUrl}
            title={`Invoice PDF: ${fileName}`}
            className="h-[60vh] w-full rounded-lg border border-border bg-muted xl:h-[80vh]"
          />
        ) : (
          <p className="rounded-lg border border-dashed border-border p-6 text-sm text-muted-foreground">
            The PDF couldn&apos;t be loaded.
          </p>
        )}
      </section>

      <div className="flex min-w-0 flex-col gap-6">
        {stillReading ? (
          <Notice tone="muted">
            This invoice is still being read. If it&apos;s been more than a few minutes, read it again.
          </Notice>
        ) : null}
        {invoice.status === "failed" && invoice.extraction_error ? (
          <Notice tone="error">{invoice.extraction_error} You can read it again or enter the lines by hand.</Notice>
        ) : null}
        {invoice.status === "approved" ? (
          <Notice tone="success">
            Approved. These prices are in each product&apos;s price history. Reopen to make changes.
          </Notice>
        ) : null}

        <section aria-labelledby="inv-details" className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4">
          <h2 id="inv-details" className="text-base font-semibold text-foreground">
            Invoice details
          </h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Invoice number" id="inv-number">
              <Input
                id="inv-number"
                value={header.invoice_number}
                disabled={!editable || busy}
                maxLength={60}
                onChange={(e) => {
                  setHeader({ ...header, invoice_number: e.target.value })
                  setDirty(true)
                }}
              />
            </Field>
            <Field label="Invoice date" id="inv-date">
              <Input
                id="inv-date"
                type="date"
                value={header.invoice_date}
                disabled={!editable || busy}
                onChange={(e) => {
                  setHeader({ ...header, invoice_date: e.target.value })
                  setDirty(true)
                }}
              />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {HEADER_MONEY.map(({ key, label }) => (
              <Field key={key} label={label} id={`inv-${key}`}>
                <Input
                  id={`inv-${key}`}
                  inputMode="decimal"
                  className="tabular-nums"
                  value={header[key]}
                  disabled={!editable || busy}
                  onChange={(e) => {
                    setHeader({ ...header, [key]: e.target.value })
                    setDirty(true)
                  }}
                />
              </Field>
            ))}
          </div>
          <div className="flex flex-col gap-1 rounded-md bg-muted px-3 py-2 text-sm">
            <div className="flex justify-between gap-4">
              <span className="text-muted-foreground">Lines add up to</span>
              <span className="tabular-nums text-foreground">{formatMoney(linesTotal)}</span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-muted-foreground">
                Lines + tax{deposits ? " + deposits" : ""}
              </span>
              <span className="tabular-nums text-foreground">{formatMoney(expectedTotal)}</span>
            </div>
            {totalDiff !== null && Math.abs(totalDiff) > 0.05 ? (
              <p className="flex items-start gap-1.5 text-destructive">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                {`Off from the invoice total by ${formatMoney(Math.abs(totalDiff))}. Check for missed lines, deposits, credits, or fees.`}
              </p>
            ) : totalDiff !== null ? (
              <p className="flex items-center gap-1.5 text-foreground">
                <Check className="h-4 w-4 text-primary" aria-hidden="true" />
                Matches the invoice total.
              </p>
            ) : null}
          </div>
          <Field label="Notes" id="inv-notes">
            <Textarea
              id="inv-notes"
              rows={2}
              maxLength={2000}
              value={header.notes}
              disabled={!editable || busy}
              onChange={(e) => {
                setHeader({ ...header, notes: e.target.value })
                setDirty(true)
              }}
            />
          </Field>
        </section>

        <section aria-labelledby="inv-lines" className="flex flex-col gap-3">
          <div className="flex items-end justify-between gap-2">
            <div>
              <h2 id="inv-lines" className="text-base font-semibold text-foreground">
                Lines
              </h2>
              <p className="text-sm leading-relaxed text-muted-foreground">
                {unmatched
                  ? `${unmatched} product line${unmatched === 1 ? "" : "s"} still need a product. Mark anything you don't track as Other.`
                  : "Check each match and price before approving."}
              </p>
            </div>
            {editable ? (
              <Button size="sm" variant="outline" onClick={addLine} disabled={busy}>
                <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
                Add line
              </Button>
            ) : null}
          </div>

          {draft.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
              No lines yet.
            </p>
          ) : (
            <ol className="flex flex-col gap-3">
              {draft.map((line, index) => {
                const product = line.product_id ? productById.get(line.product_id) : undefined
                const qty = toNum(line.quantity)
                const price = toNum(line.unit_price)
                const ext = toNum(line.extended_price)
                const unit = line.unit || null
                const each = product ? costPerEach(unit, price, product.units_per_case) : null
                const previous = product ? lastPrice[product.id] : undefined
                const change = previous ? pctChange(previous.cost_per_each, each) : null
                const mathOff =
                  qty !== null && price !== null && ext !== null && Math.abs(qty * price - ext) > 0.05
                const rec = product ? received[product.id] : undefined
                const invoicedEach =
                  product && qty !== null ? (unit === "case" ? qty * product.units_per_case : qty) : null
                const qtyOff =
                  rec?.received_qty !== null && rec?.received_qty !== undefined && invoicedEach !== null
                    ? invoicedEach !== rec.received_qty
                    : false
                const isProduct = line.line_type === "product"
                const id = `line-${index}`

                return (
                  <li
                    key={line.key}
                    className={cn(
                      "flex flex-col gap-3 rounded-lg border bg-card p-3",
                      isProduct && !line.product_id ? "border-primary/50" : "border-border",
                    )}
                  >
                    <div className="flex items-start gap-2">
                      <span className="mt-2 w-6 shrink-0 text-xs tabular-nums text-muted-foreground">{index + 1}</span>
                      <div className="flex min-w-0 flex-1 flex-col gap-1">
                        <Label htmlFor={`${id}-desc`} className="sr-only">
                          Description
                        </Label>
                        <Input
                          id={`${id}-desc`}
                          value={line.description}
                          maxLength={300}
                          disabled={!editable || busy}
                          onChange={(e) => updateLine(line.key, { description: e.target.value })}
                        />
                      </div>
                      <Label htmlFor={`${id}-type`} className="sr-only">
                        Line type
                      </Label>
                      <select
                        id={`${id}-type`}
                        className={cn(SELECT_CLASS, "w-36 shrink-0")}
                        value={line.line_type}
                        disabled={!editable || busy}
                        onChange={(e) => updateLine(line.key, { line_type: e.target.value as InvoiceLineType })}
                      >
                        {INVOICE_LINE_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {INVOICE_LINE_TYPE_LABEL[t]}
                          </option>
                        ))}
                      </select>
                      {editable ? (
                        <Button
                          size="icon"
                          variant="ghost"
                          className="shrink-0"
                          disabled={busy}
                          onClick={() => {
                            setDraft((prev) => prev.filter((l) => l.key !== line.key))
                            setDirty(true)
                          }}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                          <span className="sr-only">Remove line {index + 1}</span>
                        </Button>
                      ) : null}
                    </div>

                    <div className="grid grid-cols-2 gap-2 pl-8 sm:grid-cols-5">
                      <Field label="Item #" id={`${id}-code`} small>
                        <Input
                          id={`${id}-code`}
                          value={line.vendor_item_code}
                          maxLength={60}
                          disabled={!editable || busy}
                          onChange={(e) => updateLine(line.key, { vendor_item_code: e.target.value })}
                        />
                      </Field>
                      <Field label="Qty" id={`${id}-qty`} small>
                        <Input
                          id={`${id}-qty`}
                          inputMode="decimal"
                          className="tabular-nums"
                          value={line.quantity}
                          disabled={!editable || busy}
                          onChange={(e) => updateLine(line.key, { quantity: e.target.value })}
                        />
                      </Field>
                      <Field label="Unit" id={`${id}-unit`} small>
                        <select
                          id={`${id}-unit`}
                          className={SELECT_CLASS}
                          value={line.unit}
                          disabled={!editable || busy}
                          onChange={(e) => updateLine(line.key, { unit: e.target.value as DraftLine["unit"] })}
                        >
                          <option value="">—</option>
                          <option value="case">Case</option>
                          <option value="each">Each</option>
                        </select>
                      </Field>
                      <Field label="Unit price" id={`${id}-price`} small>
                        <Input
                          id={`${id}-price`}
                          inputMode="decimal"
                          className="tabular-nums"
                          value={line.unit_price}
                          disabled={!editable || busy}
                          onChange={(e) => updateLine(line.key, { unit_price: e.target.value })}
                        />
                      </Field>
                      <Field label="Line total" id={`${id}-ext`} small>
                        <Input
                          id={`${id}-ext`}
                          inputMode="decimal"
                          className="tabular-nums"
                          value={line.extended_price}
                          disabled={!editable || busy}
                          onChange={(e) => updateLine(line.key, { extended_price: e.target.value })}
                        />
                      </Field>
                    </div>

                    {isProduct ? (
                      <div className="flex flex-col gap-2 pl-8">
                        <Field
                          label={
                            line.match_source === "code"
                              ? "Product (matched by item #)"
                              : line.match_source === "ai"
                                ? "Product (suggested, please check)"
                                : "Product"
                          }
                          id={`${id}-product`}
                          small
                        >
                          <select
                            id={`${id}-product`}
                            className={SELECT_CLASS}
                            value={line.product_id}
                            disabled={!editable || busy}
                            onChange={(e) =>
                              updateLine(line.key, { product_id: e.target.value, match_source: e.target.value ? "manual" : null })
                            }
                          >
                            <option value="">Choose a product…</option>
                            <optgroup label="From this vendor">
                              {vendorProducts.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.label}
                                  {p.vendor_item_code ? ` · #${p.vendor_item_code}` : ""}
                                  {p.discontinued ? " · discontinued" : ""}
                                </option>
                              ))}
                            </optgroup>
                            <optgroup label="All other products">
                              {otherProducts.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.label}
                                  {p.discontinued ? " · discontinued" : ""}
                                </option>
                              ))}
                            </optgroup>
                          </select>
                        </Field>

                        {product ? (
                          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs leading-relaxed">
                            <li className="text-muted-foreground">
                              {each !== null ? `${formatMoney(each, 4)} per unit · ${product.units_per_case}/case` : "Set unit and price"}
                            </li>
                            {previous ? (
                              <li
                                className={cn(
                                  change !== null && Math.abs(change) >= 0.5
                                    ? change > 0
                                      ? "text-destructive"
                                      : "text-primary"
                                    : "text-muted-foreground",
                                )}
                              >
                                {`Last paid ${formatMoney(previous.cost_per_each, 4)}/unit on ${formatCountDate(previous.invoice_date)}`}
                                {change !== null && Math.abs(change) >= 0.5
                                  ? ` (${change > 0 ? "+" : ""}${change.toFixed(1)}%)`
                                  : ""}
                              </li>
                            ) : (
                              <li className="text-muted-foreground">First price recorded from this vendor</li>
                            )}
                            {qtyOff ? (
                              <li className="text-destructive">
                                {`Invoiced ${invoicedEach} units, received ${rec?.received_qty}`}
                              </li>
                            ) : null}
                            {line.vendor_item_code && product.vendor_item_code && product.vendor_item_code !== line.vendor_item_code ? (
                              <li className="text-destructive">{`Saved item # is ${product.vendor_item_code}`}</li>
                            ) : null}
                          </ul>
                        ) : null}
                      </div>
                    ) : null}

                    {mathOff ? (
                      <p className="flex items-center gap-1.5 pl-8 text-xs text-destructive">
                        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                        Qty × unit price doesn&apos;t equal the line total.
                      </p>
                    ) : null}
                  </li>
                )
              })}
            </ol>
          )}
        </section>

        <div className="sticky bottom-0 -mx-1 flex flex-wrap items-center justify-between gap-2 border-t border-border bg-background/95 px-1 py-3 backdrop-blur">
          <div className="flex flex-wrap gap-2">
            {invoice.status !== "approved" ? (
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="ghost" size="sm" disabled={busy} className="text-destructive">
                    <Trash2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
                    Delete
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Delete this invoice?</AlertDialogTitle>
                    <AlertDialogDescription>The PDF and its lines will be removed. This can&apos;t be undone.</AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction onClick={remove}>Delete</AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            ) : null}
            {invoice.status !== "approved" ? (
              <Button variant="outline" size="sm" onClick={reread} disabled={busy}>
                {rereading ? (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles className="mr-1.5 h-4 w-4" aria-hidden="true" />
                )}
                {rereading ? "Reading…" : "Read again"}
              </Button>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {invoice.status === "approved" ? (
              <Button variant="outline" size="sm" onClick={reopen} disabled={busy}>
                <RotateCcw className="mr-1.5 h-4 w-4" aria-hidden="true" />
                Reopen
              </Button>
            ) : null}
            {editable ? (
              <>
                <Button variant="outline" size="sm" onClick={() => save(false)} disabled={busy || !dirty}>
                  Save
                </Button>
                <Button size="sm" onClick={() => save(true)} disabled={busy || unmatched > 0}>
                  {pending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" /> : <Check className="mr-1.5 h-4 w-4" aria-hidden="true" />}
                  Approve prices
                </Button>
              </>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  )
}

function Field({ label, id, small, children }: { label: string; id: string; small?: boolean; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Label htmlFor={id} className={cn(small && "text-xs font-normal text-muted-foreground")}>
        {label}
      </Label>
      {children}
    </div>
  )
}

function Notice({ tone, children }: { tone: "muted" | "error" | "success"; children: React.ReactNode }) {
  return (
    <p
      role="status"
      className={cn(
        "rounded-lg border px-4 py-3 text-sm leading-relaxed",
        tone === "muted" && "border-border bg-muted text-muted-foreground",
        tone === "error" && "border-destructive/40 bg-destructive/10 text-destructive",
        tone === "success" && "border-accent-foreground/30 bg-accent text-accent-foreground",
      )}
    >
      {children}
    </p>
  )
}
