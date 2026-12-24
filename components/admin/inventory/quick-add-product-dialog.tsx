"use client"

import { useMemo, useState, useTransition } from "react"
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
import { quickAddInvoiceProduct } from "@/app/admin/inventory/invoice-actions"
import type { QuickAddedProduct } from "@/lib/inventory/quick-add-product"
import { ORDER_UNIT_RULES, ORDER_UNIT_RULE_LABEL, type OrderUnitRule } from "@/lib/inventory/format"

const SELECT_CLASS =
  "h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"

const NEW = "__new__"
const NONE = ""

export type QuickAddSeed = {
  description: string
  vendor_item_code: string
  unit: "case" | "each" | ""
}

export type QuickAddCatalog = {
  categories: { id: number; name: string }[]
  subcategories: { id: number; category_id: number; name: string }[]
  containerSizes: string[]
}

export type QuickAddFields = {
  brand: string
  name: string
  categoryId: number | null
  newCategory: string | null
  subcategoryId: number | null
  newSubcategory: string | null
  container_size: string
  units_per_case: number
  order_unit: OrderUnitRule
  vendor_item_code: string | null
}

type QuickAddSubmit<P extends QuickAddedProduct> = (
  fields: QuickAddFields,
) => Promise<{ ok: boolean; error?: string; product?: P; warning?: string }>

/** Pass `invoiceId` for invoice lines, or `submit` to save through another server action. */
export function QuickAddProductDialog<P extends QuickAddedProduct = QuickAddedProduct>({
  invoiceId,
  submit,
  vendorName,
  catalog,
  seed,
  onOpenChange,
  onAdded,
}: {
  invoiceId?: string
  submit?: QuickAddSubmit<P>
  vendorName: string
  catalog: QuickAddCatalog
  seed: QuickAddSeed | null
  onOpenChange: (open: boolean) => void
  onAdded: (product: P) => void
}) {
  const save: QuickAddSubmit<P> =
    submit ?? ((fields) => quickAddInvoiceProduct({ ...fields, invoiceId }) as ReturnType<QuickAddSubmit<P>>)
  return (
    <Dialog open={seed !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        {seed ? (
          <QuickAddForm
            save={save}
            vendorName={vendorName}
            catalog={catalog}
            seed={seed}
            onCancel={() => onOpenChange(false)}
            onAdded={onAdded}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function QuickAddForm<P extends QuickAddedProduct>({
  save,
  vendorName,
  catalog,
  seed,
  onCancel,
  onAdded,
}: {
  save: QuickAddSubmit<P>
  vendorName: string
  catalog: QuickAddCatalog
  seed: QuickAddSeed
  onCancel: () => void
  onAdded: (product: P) => void
}) {
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState({
    brand: "",
    name: seed.description.trim(),
    category: NONE,
    newCategory: "",
    subcategory: NONE,
    newSubcategory: "",
    size: NONE,
    newSize: "",
    units_per_case: seed.unit === "each" ? "1" : "",
    order_unit: (seed.unit || "case") as OrderUnitRule,
    vendor_item_code: seed.vendor_item_code.trim(),
  })

  const upc = Number(form.units_per_case)
  const singleUnit = Number.isInteger(upc) && upc === 1
  const addingCategory = form.category === NEW
  const addingSubcategory = addingCategory || form.subcategory === NEW
  const addingSize = form.size === NEW
  const subOptions = useMemo(
    () => catalog.subcategories.filter((s) => String(s.category_id) === form.category),
    [catalog.subcategories, form.category],
  )

  function set<K extends keyof typeof form>(key: K) {
    return (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
      setForm((f) => ({ ...f, [key]: e.target.value }))
  }

  function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    startTransition(async () => {
      const result = await save({
        brand: form.brand,
        name: form.name,
        categoryId: addingCategory || !form.category ? null : Number(form.category),
        newCategory: addingCategory ? form.newCategory : null,
        subcategoryId: addingSubcategory || !form.subcategory ? null : Number(form.subcategory),
        newSubcategory: addingSubcategory ? form.newSubcategory : null,
        container_size: addingSize ? form.newSize : form.size,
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
          <select
            id="qa-category"
            required
            className={SELECT_CLASS}
            value={form.category}
            onChange={(e) => setForm((f) => ({ ...f, category: e.target.value, subcategory: NONE }))}
          >
            <option value={NONE} disabled>
              Choose a category
            </option>
            {catalog.categories.map((c) => (
              <option key={c.id} value={String(c.id)}>
                {c.name}
              </option>
            ))}
            <option value={NEW}>+ Add new category…</option>
          </select>
          {addingCategory ? (
            <Input
              aria-label="New category name"
              required
              autoFocus
              maxLength={80}
              placeholder="New category name"
              value={form.newCategory}
              onChange={set("newCategory")}
            />
          ) : null}
        </FormField>

        <FormField id="qa-subcategory" label="Subcategory" hint="Optional.">
          {addingCategory ? null : (
            <select
              id="qa-subcategory"
              className={SELECT_CLASS}
              value={form.subcategory}
              disabled={!form.category}
              onChange={set("subcategory")}
            >
              <option value={NONE}>{form.category ? "None" : "Choose a category first"}</option>
              {subOptions.map((s) => (
                <option key={s.id} value={String(s.id)}>
                  {s.name}
                </option>
              ))}
              {form.category ? <option value={NEW}>+ Add new subcategory…</option> : null}
            </select>
          )}
          {addingSubcategory ? (
            <Input
              id={addingCategory ? "qa-subcategory" : undefined}
              aria-label={addingCategory ? undefined : "New subcategory name"}
              autoFocus={!addingCategory}
              maxLength={80}
              placeholder="New subcategory name"
              value={form.newSubcategory}
              onChange={set("newSubcategory")}
            />
          ) : null}
        </FormField>

        <FormField id="qa-size" label="Container size">
          <select id="qa-size" required className={SELECT_CLASS} value={form.size} onChange={set("size")}>
            <option value={NONE} disabled>
              Choose a size
            </option>
            {catalog.containerSizes.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
            <option value={NEW}>+ Add new size…</option>
          </select>
          {addingSize ? (
            <Input
              aria-label="New container size"
              required
              autoFocus
              maxLength={40}
              placeholder="e.g. 375 ML"
              value={form.newSize}
              onChange={set("newSize")}
            />
          ) : null}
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
        New categories and subcategories appear in Setup. Pars, storage areas, and count units can be set on the product
        page afterward.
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
