"use client"

import { useMemo, useState, useTransition } from "react"
import dynamic from "next/dynamic"
import { useRouter } from "next/navigation"
import { AlertTriangle, Loader2, Plus, RefreshCw, Trash2 } from "lucide-react"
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
  deleteOrderImport,
  importOrder,
  quickAddOrderImportProduct,
  saveOrderImportReview,
  type OrderImportAddedProduct,
} from "@/app/admin/inventory/order-import-actions"
import { QuickAddProductDialog, type QuickAddCatalog, type QuickAddSeed } from "@/components/admin/inventory/quick-add-product-dialog"
import {
  ORDER_IMPORT_STATUS_LABEL,
  defaultOrderUnit,
  unitChoices,
  type OrderImportStatus,
  type ProductUnit,
} from "@/lib/inventory/order-import"
import { cn } from "@/lib/utils"

const InvoicePdfViewer = dynamic(() => import("./invoice-pdf-viewer"), {
  ssr: false,
  loading: () => (
    <div className="flex h-[60vh] items-center justify-center rounded-lg border border-border bg-muted text-sm text-muted-foreground xl:h-[80vh]">
      Loading PDF...
    </div>
  ),
})

const SELECT_CLASS =
  "h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"

export interface ImportProductOption {
  id: string
  label: string
  units_per_case: number
  base_unit: string
  units: ProductUnit[]
  fromVendor: boolean
  discontinued: boolean
}

export interface ImportLine {
  id: string
  line_no: number
  vendor_item_code: string | null
  description: string
  quantity: number | null
  unit_label: "case" | "each" | null
  unit_id: string | null
  unit_price: number | null
  extended_price: number | null
  product_id: string | null
  match_source: "code" | "ai" | "manual" | null
  is_skipped: boolean
}

type Row = {
  key: string
  id: string | null
  description: string
  vendorItemCode: string
  productId: string
  quantity: string
  unitId: string
  unitPrice: string
  unitLabel: "case" | "each" | null
  extendedPrice: number | null
  matchSource: ImportLine["match_source"]
  isSkipped: boolean
}

const MATCH_LABEL: Record<NonNullable<ImportLine["match_source"]>, string> = {
  code: "Matched by item #",
  ai: "Suggested match",
  manual: "Matched by you",
}

function toRow(line: ImportLine): Row {
  return {
    key: line.id,
    id: line.id,
    description: line.description,
    vendorItemCode: line.vendor_item_code ?? "",
    productId: line.product_id ?? "",
    quantity: line.quantity == null ? "" : String(line.quantity),
    unitId: line.unit_id ?? "",
    unitPrice: line.unit_price == null ? "" : String(line.unit_price),
    unitLabel: line.unit_label,
    extendedPrice: line.extended_price,
    matchSource: line.match_source,
    isSkipped: line.is_skipped,
  }
}

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" })

export function OrderImportReview({
  importId,
  status,
  vendorName,
  fileName,
  pdfUrl,
  extractionError,
  header,
  lines,
  products: initialProducts,
  catalog,
  canAddProducts,
}: {
  importId: string
  status: OrderImportStatus
  vendorName: string
  fileName: string
  pdfUrl: string | null
  extractionError: string | null
  header: { vendorOrderNumber: string | null; orderDate: string | null; notes: string | null }
  lines: ImportLine[]
  products: ImportProductOption[]
  catalog: QuickAddCatalog
  canAddProducts: boolean
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [rereading, setRereading] = useState(false)
  const [products, setProducts] = useState(initialProducts)
  const [rows, setRows] = useState<Row[]>(() => lines.map(toRow))
  const [orderNumber, setOrderNumber] = useState(header.vendorOrderNumber ?? "")
  const [orderDate, setOrderDate] = useState(header.orderDate ?? "")
  const [notes, setNotes] = useState(header.notes ?? "")
  const [quickAdd, setQuickAdd] = useState<{ key: string; seed: QuickAddSeed } | null>(null)

  const editable = status === "needs_review" || status === "failed"
  const busy = pending || rereading
  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products])
  const vendorProducts = products.filter((p) => p.fromVendor)
  const otherProducts = products.filter((p) => !p.fromVendor)

  const active = rows.filter((r) => !r.isSkipped)
  const unmatched = active.filter((r) => !r.productId).length
  const missingQty = active.filter((r) => r.productId && !(Number(r.quantity) > 0)).length
  const duplicateIds = useMemo(() => {
    const seen = new Map<string, number>()
    for (const r of active) if (r.productId) seen.set(r.productId, (seen.get(r.productId) ?? 0) + 1)
    return new Set([...seen].filter(([, n]) => n > 1).map(([id]) => id))
  }, [active])
  const estimatedTotal = active.reduce((sum, r) => {
    const q = Number(r.quantity)
    const p = Number(r.unitPrice)
    return r.quantity && r.unitPrice && Number.isFinite(q * p) ? sum + q * p : sum
  }, 0)
  const ready = active.length > 0 && unmatched === 0 && missingQty === 0 && duplicateIds.size === 0

  function update(key: string, patch: Partial<Row>) {
    setRows((current) => current.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  }

  function chooseProduct(row: Row, productId: string) {
    const product = productById.get(productId)
    if (!product) return update(row.key, { productId: "", unitId: "", matchSource: null })
    const qty = row.quantity === "" ? null : Number(row.quantity)
    // Convert the document's quantity only on a line's first match; switching products keeps what's entered.
    const unit = defaultOrderUnit(product, row.unitLabel, row.productId ? null : qty)
    update(row.key, {
      productId,
      unitId: unit.unitId ?? "",
      quantity: !row.productId && unit.quantity != null ? String(unit.quantity) : row.quantity,
      matchSource: "manual",
    })
  }

  function addRow() {
    setRows((current) => [
      ...current,
      {
        key: `new-${crypto.randomUUID()}`,
        id: null,
        description: "",
        vendorItemCode: "",
        productId: "",
        quantity: "",
        unitId: "",
        unitPrice: "",
        unitLabel: null,
        extendedPrice: null,
        matchSource: null,
        isSkipped: false,
      },
    ])
  }

  function payload() {
    const number = (v: string) => (v.trim() === "" ? null : Number(v))
    return {
      importId,
      vendorOrderNumber: orderNumber || null,
      orderDate: orderDate || null,
      notes: notes || null,
      lines: rows
        .filter((r) => r.id || r.description.trim() || r.productId)
        .map((r) => ({
          id: r.id,
          description: r.description.trim() || productById.get(r.productId)?.label || "",
          vendorItemCode: r.vendorItemCode || null,
          productId: r.productId || null,
          quantity: number(r.quantity),
          unitId: r.productId && r.unitId ? r.unitId : null,
          unitPrice: number(r.unitPrice),
          isSkipped: r.isSkipped,
        })),
    }
  }

  function save() {
    startTransition(async () => {
      const result = await saveOrderImportReview(payload())
      if (!result.ok) return void toast.error(result.error ?? "Couldn't save.")
      toast.success("Review saved.")
      router.refresh()
    })
  }

  function finalize() {
    startTransition(async () => {
      const result = await importOrder(payload())
      if (!result.ok || !result.id) return void toast.error(result.error ?? "Couldn't import the order.")
      toast.success("Order imported. It's now marked as ordered and ready to receive.")
      router.push(`/admin/inventory/orders/${result.id}`)
    })
  }

  function remove() {
    startTransition(async () => {
      const result = await deleteOrderImport(importId)
      if (!result.ok) return void toast.error(result.error ?? "Couldn't delete the upload.")
      toast.success("Upload deleted.")
      router.push("/admin/inventory/orders")
    })
  }

  async function reread() {
    setRereading(true)
    try {
      const response = await fetch(`/admin/inventory/order-imports/${importId}/extract`, { method: "POST" })
      const body = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null
      if (!body?.ok) toast.error(body?.error ?? "The order couldn't be read.")
      else toast.success("Order read again.")
    } catch {
      toast.error("Reading the order timed out. Try again.")
    }
    // Lines are held in local state, so reload to pick up the freshly read ones.
    window.location.reload()
  }

  const quickAddRow = quickAdd ? rows.find((r) => r.key === quickAdd.key) : undefined

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
      <section aria-label="Uploaded PDF" className="flex flex-col gap-2 xl:sticky xl:top-4 xl:self-start">
        {pdfUrl ? (
          <InvoicePdfViewer url={pdfUrl} fileName={fileName} />
        ) : (
          <p className="rounded-lg border border-border bg-muted p-6 text-sm text-muted-foreground">
            The PDF couldn&apos;t be loaded.
          </p>
        )}
      </section>

      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card p-4">
          <span
            className={cn(
              "rounded-full px-2.5 py-0.5 text-xs font-medium",
              status === "failed" ? "bg-destructive/10 text-destructive" : "bg-secondary text-secondary-foreground",
            )}
          >
            {ORDER_IMPORT_STATUS_LABEL[status]}
          </span>
          <p className="flex-1 text-sm leading-relaxed text-muted-foreground">
            Importing creates a normal {vendorName} order that&apos;s already marked as ordered, so it can be received and
            matched to its invoice like any other.
          </p>
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={reread}>
            {rereading ? (
              <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="mr-1.5 h-4 w-4" aria-hidden="true" />
            )}
            {rereading ? "Reading…" : "Read PDF again"}
          </Button>
        </div>

        {status === "failed" && extractionError ? (
          <p role="alert" className="flex gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm leading-relaxed text-destructive">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{extractionError} You can also add the lines by hand below.</span>
          </p>
        ) : null}
        {!editable ? (
          <p role="status" className="rounded-lg border border-border bg-muted p-4 text-sm leading-relaxed text-muted-foreground">
            This order is still being read. If it&apos;s been more than a few minutes, choose Read PDF again.
          </p>
        ) : null}

        <fieldset disabled={!editable || busy} className="grid grid-cols-1 gap-4 rounded-lg border border-border bg-card p-4 sm:grid-cols-2">
          <legend className="sr-only">Order details</legend>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="oi-number">Vendor order #</Label>
            <Input id="oi-number" maxLength={60} value={orderNumber} onChange={(e) => setOrderNumber(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="oi-date">Date ordered</Label>
            <Input id="oi-date" type="date" value={orderDate} onChange={(e) => setOrderDate(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <Label htmlFor="oi-notes">Notes</Label>
            <Textarea id="oi-notes" rows={2} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
        </fieldset>

        <section aria-labelledby="oi-lines-heading" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 id="oi-lines-heading" className="text-lg font-semibold text-foreground">
                Items ordered
              </h2>
              <p className="text-sm leading-relaxed text-muted-foreground">
                {`${active.length} ${active.length === 1 ? "line" : "lines"}`}
                {unmatched ? ` · ${unmatched} need a product` : ""}
                {missingQty ? ` · ${missingQty} need a quantity` : ""}
                {estimatedTotal ? ` · about ${money(estimatedTotal)}` : ""}
              </p>
            </div>
            <Button type="button" variant="outline" size="sm" disabled={!editable || busy} onClick={addRow}>
              <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Add a line
            </Button>
          </div>

          {rows.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
              No lines yet. Read the PDF again or add the lines by hand.
            </p>
          ) : (
            <ol className="flex flex-col gap-3">
              {rows.map((row, index) => {
                const product = row.productId ? productById.get(row.productId) : undefined
                const choices = product ? unitChoices(product) : []
                const isDuplicate = Boolean(row.productId && !row.isSkipped && duplicateIds.has(row.productId))
                return (
                  <li
                    key={row.key}
                    className={cn(
                      "flex flex-col gap-3 rounded-lg border bg-card p-4",
                      row.isSkipped ? "border-border opacity-60" : !row.productId || isDuplicate ? "border-destructive/50" : "border-border",
                    )}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      {row.id ? (
                        <div className="min-w-0">
                          <p className="text-pretty text-sm font-medium leading-relaxed text-foreground">
                            <span className="sr-only">{`Line ${index + 1}: `}</span>
                            {row.description}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {[
                              row.vendorItemCode ? `Item # ${row.vendorItemCode}` : null,
                              row.unitLabel ? `Ordered by the ${row.unitLabel}` : null,
                              row.extendedPrice != null ? `Line total ${money(row.extendedPrice)}` : null,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        </div>
                      ) : (
                        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                          <Label htmlFor={`oi-desc-${row.key}`}>Description</Label>
                          <Input
                            id={`oi-desc-${row.key}`}
                            maxLength={300}
                            disabled={!editable || busy}
                            placeholder="As written on the order"
                            value={row.description}
                            onChange={(e) => update(row.key, { description: e.target.value })}
                          />
                        </div>
                      )}
                      <label className="flex shrink-0 items-center gap-2 text-sm text-muted-foreground">
                        <input
                          type="checkbox"
                          className="h-4 w-4 accent-primary"
                          disabled={!editable || busy}
                          checked={row.isSkipped}
                          onChange={(e) => update(row.key, { isSkipped: e.target.checked })}
                        />
                        Skip
                      </label>
                    </div>

                    {row.isSkipped ? null : (
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-6">
                        <div className="col-span-2 flex flex-col gap-1.5 sm:col-span-6">
                          <div className="flex items-center justify-between gap-2">
                            <Label htmlFor={`oi-product-${row.key}`}>Product</Label>
                            {row.matchSource && row.productId ? (
                              <span className="text-xs text-muted-foreground">{MATCH_LABEL[row.matchSource]}</span>
                            ) : null}
                          </div>
                          <select
                            id={`oi-product-${row.key}`}
                            className={SELECT_CLASS}
                            disabled={!editable || busy}
                            value={row.productId}
                            aria-invalid={!row.productId || isDuplicate}
                            onChange={(e) => chooseProduct(row, e.target.value)}
                          >
                            <option value="">Not matched yet</option>
                            {vendorProducts.length ? (
                              <optgroup label={`From ${vendorName}`}>
                                {vendorProducts.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.discontinued ? `${p.label} (not carried)` : p.label}
                                  </option>
                                ))}
                              </optgroup>
                            ) : null}
                            <optgroup label="Other products">
                              {otherProducts.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.discontinued ? `${p.label} (not carried)` : p.label}
                                </option>
                              ))}
                            </optgroup>
                          </select>
                          {isDuplicate ? (
                            <p className="text-xs text-destructive">
                              This product is on another line too. Combine the quantities on one line and skip the other.
                            </p>
                          ) : null}
                          {!row.productId && canAddProducts && editable ? (
                            <Button
                              type="button"
                              variant="link"
                              size="sm"
                              className="h-auto self-start p-0"
                              disabled={busy}
                              onClick={() =>
                                setQuickAdd({
                                  key: row.key,
                                  seed: {
                                    description: row.description,
                                    vendor_item_code: row.vendorItemCode,
                                    unit: row.unitLabel ?? "",
                                  },
                                })
                              }
                            >
                              <Plus className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                              Not in the list? Add it as a new product
                            </Button>
                          ) : null}
                        </div>

                        <div className="flex flex-col gap-1.5 sm:col-span-2">
                          <Label htmlFor={`oi-qty-${row.key}`}>Quantity</Label>
                          <Input
                            id={`oi-qty-${row.key}`}
                            type="number"
                            inputMode="decimal"
                            min={0}
                            max={100000}
                            step="any"
                            className="tabular-nums"
                            disabled={!editable || busy}
                            value={row.quantity}
                            onChange={(e) => update(row.key, { quantity: e.target.value })}
                          />
                        </div>
                        <div className="flex flex-col gap-1.5 sm:col-span-2">
                          <Label htmlFor={`oi-unit-${row.key}`}>Unit</Label>
                          <select
                            id={`oi-unit-${row.key}`}
                            className={SELECT_CLASS}
                            disabled={!editable || busy || !product}
                            value={row.unitId}
                            onChange={(e) => update(row.key, { unitId: e.target.value })}
                          >
                            {product ? (
                              choices.map((c) => (
                                <option key={c.id ?? "base"} value={c.id ?? ""}>
                                  {c.label}
                                </option>
                              ))
                            ) : (
                              <option value="">Choose a product first</option>
                            )}
                          </select>
                        </div>
                        <div className="col-span-2 flex flex-col gap-1.5 sm:col-span-2">
                          <Label htmlFor={`oi-price-${row.key}`}>Price per unit</Label>
                          <Input
                            id={`oi-price-${row.key}`}
                            type="number"
                            inputMode="decimal"
                            min={0}
                            step="0.01"
                            placeholder="Optional"
                            className="tabular-nums"
                            disabled={!editable || busy}
                            value={row.unitPrice}
                            onChange={(e) => update(row.key, { unitPrice: e.target.value })}
                          />
                        </div>
                      </div>
                    )}
                  </li>
                )
              })}
            </ol>
          )}
        </section>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button type="button" variant="ghost" className="text-destructive" disabled={busy}>
                <Trash2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
                Delete upload
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete this upload?</AlertDialogTitle>
                <AlertDialogDescription>
                  The PDF and its lines are removed. Products you added from it stay in the product list.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Keep it</AlertDialogCancel>
                <AlertDialogAction onClick={remove}>Delete</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" disabled={!editable || busy} onClick={save}>
              Save progress
            </Button>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button type="button" disabled={!editable || busy || !ready}>
                  {pending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
                  Import as order
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{`Import ${active.length} ${active.length === 1 ? "item" : "items"} as a ${vendorName} order?`}</AlertDialogTitle>
                  <AlertDialogDescription className="text-pretty leading-relaxed">
                    {`This creates a supplier order marked as ordered${orderDate ? ` on ${orderDate}` : " today"}. Matched products are marked as carried at this location, and item numbers are saved for future matching.`}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Not yet</AlertDialogCancel>
                  <AlertDialogAction onClick={finalize}>Import order</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        </div>
        {!ready && editable && active.length > 0 ? (
          <p className="text-right text-xs leading-relaxed text-muted-foreground">
            Match every line to a product and enter its quantity (or skip it) to import.
          </p>
        ) : null}
      </div>

      <QuickAddProductDialog<OrderImportAddedProduct>
        submit={(fields) => quickAddOrderImportProduct({ ...fields, importId })}
        vendorName={vendorName}
        catalog={catalog}
        seed={quickAdd?.seed ?? null}
        onOpenChange={(open) => {
          if (!open) setQuickAdd(null)
        }}
        onAdded={(added) => {
          const option: ImportProductOption = {
            id: added.id,
            label: added.label,
            units_per_case: added.units_per_case,
            base_unit: added.base_unit,
            units: added.units,
            fromVendor: true,
            discontinued: false,
          }
          setProducts((current) => [...current, option].sort((a, b) => a.label.localeCompare(b.label)))
          if (quickAddRow) {
            const qty = quickAddRow.quantity === "" ? null : Number(quickAddRow.quantity)
            const unit = defaultOrderUnit(option, quickAddRow.unitLabel, qty)
            update(quickAddRow.key, {
              productId: added.id,
              unitId: unit.unitId ?? "",
              quantity: unit.quantity != null ? String(unit.quantity) : quickAddRow.quantity,
              vendorItemCode: quickAddRow.vendorItemCode || added.vendor_item_code || "",
              matchSource: "manual",
            })
          }
          setQuickAdd(null)
        }}
      />
    </div>
  )
}
