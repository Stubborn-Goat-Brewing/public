"use client"

import { useState, useTransition } from "react"
import { Loader2 } from "lucide-react"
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
import { quickAddInvoiceProduct, type QuickAddedProduct } from "@/app/admin/inventory/invoice-actions"
import {
  BAR_CATEGORIES,
  CONTAINER_SIZES,
  ORDER_UNIT_RULES,
  ORDER_UNIT_RULE_LABEL,
  type OrderUnitRule,
} from "@/lib/inventory/format"

const SELECT_CLASS =
  "h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"

export type QuickAddSeed = {
  description: string
  vendor_item_code: string
  unit: "case" | "each" | ""
}

export function QuickAddProductDialog({
  invoiceId,
  vendorName,
  seed,
  onOpenChange,
  onAdded,
}: {
  invoiceId: string
  vendorName: string
  seed: QuickAddSeed | null
  onOpenChange: (open: boolean) => void
  onAdded: (product: QuickAddedProduct) => void
}) {
  return (
    <Dialog open={seed !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        {seed ? (
          <QuickAddForm invoiceId={invoiceId} vendorName={vendorName} seed={seed} onCancel={() => onOpenChange(false)} onAdded={onAdded} />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function QuickAddForm({
  invoiceId,
  vendorName,
  seed,
  onCancel,
  onAdded,
}: {
  invoiceId: string
  vendorName: string
  seed: QuickAddSeed
  onCancel: () => void
  onAdded: (product: QuickAddedProduct) => void
}) {
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState({
    brand: "",
    name: seed.description.trim(),
    category: "",
    container_size: "",
    units_per_case: seed.unit === "each" ? "1" : "",
    order_unit: (seed.unit || "case") as OrderUnitRule,
    vendor_item_code: seed.vendor_item_code.trim(),
  })

  const upc = Number(form.units_per_case)
  const singleUnit = Number.isInteger(upc) && upc === 1

  function set<K extends keyof typeof form>(key: K) {
    return (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
      setForm((f) => ({ ...f, [key]: e.target.value }))
  }

  function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    startTransition(async () => {
      const result = await quickAddInvoiceProduct({
        invoiceId,
        brand: form.brand,
        name: form.name,
        category: form.category,
        container_size: form.container_size,
        units_per_case: Number(form.units_per_case),
        order_unit: singleUnit ? "each" : form.order_unit,
        vendor_item_code: form.vendor_item_code || null,
      })
      if (!result.ok || !result.product) {
        setError(result.error ?? "Couldn't add the product.")
        return
      }
      toast.success("Product added and matched to this line.")
      if (result.warning) toast.warning(result.warning)
      onAdded(result.product)
    })
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>Add new product</DialogTitle>
        <DialogDescription className="text-pretty leading-relaxed">
          {`Adds it to the product list under ${vendorName} and matches this line to it.`}
        </DialogDescription>
      </DialogHeader>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <FormField id="qa-brand" label="Brand">
          <Input id="qa-brand" required autoFocus maxLength={120} value={form.brand} onChange={set("brand")} />
        </FormField>
        <FormField id="qa-name" label="Product name">
          <Input id="qa-name" required maxLength={160} value={form.name} onChange={set("name")} />
        </FormField>
        <FormField id="qa-category" label="Category">
          <select id="qa-category" required className={SELECT_CLASS} value={form.category} onChange={set("category")}>
            <option value="" disabled>
              Choose a category
            </option>
            {BAR_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </FormField>
        <FormField id="qa-size" label="Container size">
          <Input
            id="qa-size"
            required
            maxLength={40}
            list="qa-size-options"
            placeholder="e.g. 750 ML"
            value={form.container_size}
            onChange={set("container_size")}
          />
          <datalist id="qa-size-options">
            {CONTAINER_SIZES.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        </FormField>
        <FormField id="qa-upc" label="Units per case">
          <Input
            id="qa-upc"
            required
            type="number"
            inputMode="numeric"
            min={1}
            max={1000}
            step={1}
            className="tabular-nums"
            value={form.units_per_case}
            onChange={set("units_per_case")}
          />
        </FormField>
        <FormField id="qa-order-unit" label="Ordered by">
          <select
            id="qa-order-unit"
            className={SELECT_CLASS}
            value={singleUnit ? "each" : form.order_unit}
            disabled={singleUnit}
            onChange={set("order_unit")}
          >
            {ORDER_UNIT_RULES.map((r) => (
              <option key={r} value={r}>
                {ORDER_UNIT_RULE_LABEL[r]}
              </option>
            ))}
          </select>
        </FormField>
        <FormField id="qa-code" label={`${vendorName} item #`} hint="Optional. Lets future invoices match automatically.">
          <Input id="qa-code" maxLength={60} value={form.vendor_item_code} onChange={set("vendor_item_code")} />
        </FormField>
      </div>

      <p className="text-xs leading-relaxed text-muted-foreground">
        Pars, storage areas, and count units can be set on the product page afterward.
      </p>

      {error ? (
        <p role="alert" className="text-sm leading-relaxed text-destructive">
          {error}
        </p>
      ) : null}

      <DialogFooter>
        <Button type="button" variant="ghost" disabled={pending} onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
          Add product
        </Button>
      </DialogFooter>
    </form>
  )
}

function FormField({
  id,
  label,
  hint,
  children,
}: {
  id: string
  label: string
  hint?: string
  children: React.ReactNode
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint ? <p className="text-xs leading-relaxed text-muted-foreground">{hint}</p> : null}
    </div>
  )
}
