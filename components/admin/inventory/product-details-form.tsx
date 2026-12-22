"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { deleteProduct, saveProduct } from "@/app/admin/inventory/actions"
import { saveItemSetup } from "@/app/admin/inventory/setup-actions"
import {
  ItemSetupFields,
  NEW_ITEM_SETUP,
  type CategoryOption,
  type ItemSetupFieldValues,
} from "./item-setup-form"
import {
  CONTAINER_SIZES,
  ORDER_UNIT_RULES,
  ORDER_UNIT_RULE_LABEL,
  type OrderUnitRule,
  type ProductStatus,
} from "@/lib/inventory/format"
import { buildItemId } from "@/lib/inventory/sku"
import { cn } from "@/lib/utils"

export interface ProductRow {
  id: string
  sku: string
  brand: string
  name: string
  container_size: string
  units_per_case: number
  order_unit: OrderUnitRule
  vendor: string
  vendor_id: string
  /** Mirrors the subcategory name; kept on counts and orders for grouping. */
  category: string
  category_id: number | null
  subcategory_id: number | null
  status: ProductStatus
  notes: string | null
  product_locations: { location_id: number; is_stocked: boolean; par_level: number; status?: ProductStatus }[]
}

export type VendorOption = { id: string; name: string; code: string; is_active: boolean }

export type LocationOption = { id: number; name: string; is_active: boolean }

const SELECT_CLASS = "h-10 rounded-md border border-input bg-background px-3 text-sm text-foreground"
const CUSTOM_SIZE = "__custom__"

/**
 * Basic product details: vendor, naming, packaging, status, and par levels.
 * Used inline on the product page and inside the "Add product" dialog.
 */
export function ProductDetailsForm({
  product,
  locations,
  vendors,
  brands,
  sizes,
  setupCategories,
  subcategoryCode,
  onCancel,
  onSaved,
}: {
  product: ProductRow | null
  locations: LocationOption[]
  vendors: VendorOption[]
  brands: string[]
  sizes: string[]
  /** When adding a product, also collects item setup (category, subcategory, counting, dates). */
  setupCategories?: CategoryOption[]
  /** Code of the existing product's subcategory, for previewing a regenerated Item ID. */
  subcategoryCode?: string
  onCancel?: () => void
  onSaved?: () => void
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const withSetup = !product && !!setupCategories
  const [setup, setSetup] = useState<ItemSetupFieldValues>(NEW_ITEM_SETUP)
  const [form, setForm] = useState({
    vendor_id: product?.vendor_id ?? "",
    brand: product?.brand ?? "",
    name: product?.name ?? "",
    container_size: product?.container_size ?? "",
    units_per_case: String(product?.units_per_case ?? 1),
    order_unit: product?.order_unit ?? ("case" as OrderUnitRule),
    status: product?.status ?? ("carry" as ProductStatus),
    notes: product?.notes ?? "",
  })
  const [pars, setPars] = useState(() =>
    locations.map((l) => {
      const pl = product?.product_locations.find((x) => x.location_id === l.id)
      return {
        location_id: l.id,
        name: l.name,
        is_active: l.is_active,
        is_stocked: pl?.is_stocked ?? true,
        par_level: String(pl?.par_level ?? 0),
      }
    }),
  )

  const vendorOptions = vendors.filter((v) => v.is_active || v.id === product?.vendor_id)
  const vendorCode = vendors.find((v) => v.id === form.vendor_id)?.code
  const sizeOptions =
    product?.container_size && !sizes.includes(product.container_size) ? [product.container_size, ...sizes] : sizes
  const [customSize, setCustomSize] = useState(false)

  function chooseSize(e: React.ChangeEvent<HTMLSelectElement>) {
    if (e.target.value === CUSTOM_SIZE) {
      setCustomSize(true)
      setForm((f) => ({ ...f, container_size: "" }))
      return
    }
    setForm((f) => ({ ...f, container_size: e.target.value }))
  }

  function cancelCustomSize() {
    setCustomSize(false)
    setForm((f) => ({ ...f, container_size: product?.container_size ?? "" }))
  }

  const codeForId = withSetup
    ? setupCategories
        ?.find((c) => c.id === setup.categoryId)
        ?.subcategories.find((s) => s.id === setup.subcategoryId)?.code
    : subcategoryCode

  // Show the saved Item ID until a field it is built from changes. The server
  // generates the final value and adds a number if another product has it.
  const idInputsUnchanged =
    product &&
    product.vendor_id === form.vendor_id &&
    product.name.trim().toLowerCase() === form.name.trim().toLowerCase()
  const itemId = idInputsUnchanged ? product.sku : buildItemId(vendorCode, codeForId, form.name)

  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }))

  function submit(e: React.FormEvent) {
    e.preventDefault()
    if (withSetup && !setup.categoryId) {
      toast.error("Choose a category.")
      return
    }
    if (withSetup && !setup.subcategoryId) {
      toast.error("Choose a subcategory.")
      return
    }
    startTransition(async () => {
      const result = await saveProduct({
        id: product?.id,
        ...form,
        subcategory_id: withSetup ? (setup.subcategoryId ?? undefined) : undefined,
        units_per_case: Number(form.units_per_case),
        locations: pars.map((p) => ({
          location_id: p.location_id,
          is_stocked: p.is_stocked,
          par_level: Number(p.par_level || 0),
        })),
      })
      if (!result?.ok) {
        toast.error(result?.error ?? "Could not save product.")
        return
      }
      if (withSetup && result.id) {
        const setupResult = await saveItemSetup({ ...setup, productId: result.id })
        if (!setupResult.ok) {
          toast.error(`Product added, but item setup wasn't saved: ${setupResult.error ?? "unknown error"}`, {
            description: "Finish item setup on the product page.",
          })
          onSaved?.()
          router.push(`/admin/inventory/products/${result.id}`)
          return
        }
      }
      toast.success(product ? "Product updated." : "Product added.")
      const removed = result.removedFromOrders ?? []
      if (removed.length) {
        const orders = removed.map((n) => `#${n}`).join(", ")
        toast.info(`Removed from open order${removed.length === 1 ? "" : "s"} ${orders}`, {
          description: "Discontinued products are taken off orders that haven't been placed yet.",
          duration: 8000,
        })
      }
      onSaved?.()
      router.refresh()
    })
  }

  function remove() {
    if (!product) return
    if (!window.confirm(`Delete ${product.name}? This can't be undone.`)) return
    startTransition(async () => {
      const result = await deleteProduct(product.id)
      if (!result?.ok) {
        toast.error(result?.error ?? "Could not delete product.")
        return
      }
      toast.success("Product deleted.")
      router.push("/admin/inventory/products")
      router.refresh()
    })
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="p-vendor" label="Vendor" hint="Who we currently buy this from.">
          <select id="p-vendor" required className={SELECT_CLASS} value={form.vendor_id} onChange={set("vendor_id")}>
            <option value="" disabled>
              Choose a vendor
            </option>
            {vendorOptions.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name} ({v.code})
              </option>
            ))}
          </select>
        </Field>
        <Field id="p-brand" label="Brand" hint="The brand on the label.">
          <Input id="p-brand" required maxLength={120} list="brand-options" value={form.brand} onChange={set("brand")} />
          <datalist id="brand-options">
            {brands.map((b) => (
              <option key={b} value={b} />
            ))}
          </datalist>
        </Field>
        <Field id="p-name" label="Product name" className="sm:col-span-2">
          <Input id="p-name" required maxLength={160} value={form.name} onChange={set("name")} />
        </Field>
        <Field
          id="p-size"
          label="Container size"
          hint={customSize ? "For example 20 LB, 1/6 BBL, or 375 ML." : undefined}
        >
          {customSize ? (
            <div className="flex gap-2">
              <Input
                id="p-size"
                required
                autoFocus
                maxLength={40}
                placeholder="New size"
                value={form.container_size}
                onChange={set("container_size")}
              />
              <Button type="button" variant="ghost" onClick={cancelCustomSize}>
                Cancel
              </Button>
            </div>
          ) : (
            <select id="p-size" required className={SELECT_CLASS} value={form.container_size} onChange={chooseSize}>
              <option value="" disabled>
                Choose a size
              </option>
              {sizeOptions.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
              <option value={CUSTOM_SIZE}>Add a new size…</option>
            </select>
          )}
        </Field>
        <Field id="p-upc" label="Units per case">
          <Input
            id="p-upc"
            type="number"
            inputMode="numeric"
            required
            min={1}
            max={1000}
            value={form.units_per_case}
            onChange={set("units_per_case")}
          />
        </Field>
        <Field
          id="p-order-unit"
          label="Order by"
          hint={
            Number(form.units_per_case) <= 1
              ? "With 1 unit per case, this is always ordered by the each."
              : "Whether the vendor sells this by the case, by the each, or both."
          }
        >
          <select
            id="p-order-unit"
            className={SELECT_CLASS}
            value={form.order_unit}
            onChange={set("order_unit")}
            disabled={Number(form.units_per_case) <= 1}
          >
            {ORDER_UNIT_RULES.map((r) => (
              <option key={r} value={r}>
                {ORDER_UNIT_RULE_LABEL[r]}
              </option>
            ))}
          </select>
        </Field>
        <Field id="p-status" label="Status">
          <select id="p-status" className={SELECT_CLASS} value={form.status} onChange={set("status")}>
            <option value="carry">Carry</option>
            <option value="discontinue">Discontinue</option>
          </select>
        </Field>
      </div>

      <fieldset className="flex flex-col gap-3 rounded-md border border-border p-3">
        <legend className="px-1 text-sm font-medium text-foreground">Par level by location (each)</legend>
        {pars.map((p, i) => (
          <div key={p.location_id} className="flex flex-wrap items-center gap-3">
            <span className="min-w-28 flex-1 text-sm text-foreground">
              {p.name}
              {p.is_active ? null : <span className="ml-2 text-xs text-muted-foreground">Inactive</span>}
            </span>
            <div className="flex items-center gap-2">
              <Switch
                id={`stocked-${p.location_id}`}
                checked={p.is_stocked}
                onCheckedChange={(checked) =>
                  setPars((all) => all.map((x, j) => (j === i ? { ...x, is_stocked: checked } : x)))
                }
              />
              <Label htmlFor={`stocked-${p.location_id}`} className="text-sm">
                Stocked
              </Label>
            </div>
            <Input
              aria-label={`Par level at ${p.name}`}
              type="number"
              inputMode="numeric"
              min={0}
              max={100000}
              disabled={!p.is_stocked || form.status !== "carry"}
              className={cn("w-24 text-center tabular-nums")}
              value={form.status === "carry" ? p.par_level : "0"}
              onChange={(e) => setPars((all) => all.map((x, j) => (j === i ? { ...x, par_level: e.target.value } : x)))}
            />
          </div>
        ))}
        {form.status !== "carry" ? (
          <p className="text-xs leading-relaxed text-muted-foreground">
            Discontinued items are never reordered. They stay on counts until a count records zero.
          </p>
        ) : null}
      </fieldset>

      {withSetup ? (
        <div className="flex flex-col gap-6 rounded-md border border-border p-3">
          <ItemSetupFields
            value={setup}
            onChange={(patch) => setSetup((s) => ({ ...s, ...patch }))}
            categories={setupCategories}
            units={[]}
            baseUnitLocked={false}
          />
        </div>
      ) : null}

      <Field id="p-notes" label="Notes">
        <Textarea id="p-notes" rows={2} maxLength={1000} value={form.notes} onChange={set("notes")} />
      </Field>

      <Field
        id="p-sku"
        label="Item ID"
        hint="Generated from vendor, subcategory, and product name. A number is added if another product already has it."
      >
        <Input
          id="p-sku"
          readOnly
          tabIndex={-1}
          aria-live="polite"
          className="bg-muted font-mono text-muted-foreground"
          value={itemId}
          placeholder="Fills in as you enter vendor, subcategory, and name"
        />
      </Field>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
        {product ? (
          <Button type="button" variant="ghost" className="text-destructive" onClick={remove} disabled={pending}>
            <Trash2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
            Delete product
          </Button>
        ) : (
          <span />
        )}
        <div className="flex gap-2 sm:justify-end">
          {onCancel ? (
            <Button type="button" variant="outline" onClick={onCancel}>
              Cancel
            </Button>
          ) : null}
          <Button type="submit" disabled={pending}>
            {pending ? "Saving…" : product ? "Save details" : "Add product"}
          </Button>
        </div>
      </div>
    </form>
  )
}

function Field({
  id,
  label,
  hint,
  className,
  children,
}: {
  id: string
  label: string
  hint?: string
  className?: string
  children: React.ReactNode
}) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint ? <p className="text-xs leading-relaxed text-muted-foreground">{hint}</p> : null}
    </div>
  )
}
