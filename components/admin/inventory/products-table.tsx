"use client"

import { useMemo, useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { History, Pencil, Plus, Search, Trash2 } from "lucide-react"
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
import { ProductStatusBadge } from "./status-badge"
import { deleteProduct, saveProduct } from "@/app/admin/inventory/actions"
import { BAR_CATEGORIES, type BarCategory, type ProductStatus } from "@/lib/inventory/format"
import { cn } from "@/lib/utils"

export interface ProductRow {
  id: string
  sku: string
  brand: string
  name: string
  container_size: string
  units_per_case: number
  vendor: string
  category: BarCategory
  status: ProductStatus
  notes: string | null
  bar_product_locations: { location_id: number; is_stocked: boolean; par_level: number }[]
}

type Location = { id: number; name: string }

const SELECT_CLASS = "h-10 rounded-md border border-input bg-background px-3 text-sm text-foreground"

export function ProductsTable({ products, locations }: { products: ProductRow[]; locations: Location[] }) {
  const [query, setQuery] = useState("")
  const [status, setStatus] = useState<"all" | ProductStatus>("carry")
  const [category, setCategory] = useState<"all" | BarCategory>("all")
  const [editing, setEditing] = useState<ProductRow | "new" | null>(null)

  const vendors = useMemo(() => [...new Set(products.map((p) => p.vendor))].sort(), [products])

  const filtered = products.filter((p) => {
    if (status !== "all" && p.status !== status) return false
    if (category !== "all" && p.category !== category) return false
    const q = query.trim().toLowerCase()
    return !q || `${p.sku} ${p.brand} ${p.name} ${p.vendor}`.toLowerCase().includes(q)
  })

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2 md:flex-row md:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            type="search"
            placeholder="Search by name, brand, vendor, or Item ID"
            aria-label="Search products"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="pl-8"
          />
        </div>
        <select aria-label="Filter by status" className={SELECT_CLASS} value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
          <option value="carry">Carry</option>
          <option value="discontinue">Discontinue</option>
          <option value="all">All statuses</option>
        </select>
        <select aria-label="Filter by category" className={SELECT_CLASS} value={category} onChange={(e) => setCategory(e.target.value as typeof category)}>
          <option value="all">All categories</option>
          {BAR_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <Button onClick={() => setEditing("new")}>
          <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
          Add product
        </Button>
      </div>

      <p className="text-sm text-muted-foreground" aria-live="polite">
        Showing {filtered.length} of {products.length} products
      </p>

      <div className="overflow-x-auto rounded-lg border border-border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Product</TableHead>
              <TableHead>Category</TableHead>
              <TableHead>Vendor</TableHead>
              <TableHead className="text-right">Units/case</TableHead>
              {locations.map((l) => (
                <TableHead key={l.id} className="whitespace-nowrap text-right">
                  Par · {l.name}
                </TableHead>
              ))}
              <TableHead>Status</TableHead>
              <TableHead>
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6 + locations.length} className="py-8 text-center text-muted-foreground">
                  No products match.
                </TableCell>
              </TableRow>
            ) : (
              filtered.map((p) => (
                <TableRow key={p.id}>
                  <TableCell>
                    <span className="font-medium text-foreground">{p.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {p.brand} · {p.container_size} · <span className="font-mono">{p.sku}</span>
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{p.category}</TableCell>
                  <TableCell>{p.vendor}</TableCell>
                  <TableCell className="text-right tabular-nums">{p.units_per_case}</TableCell>
                  {locations.map((l) => {
                    const pl = p.bar_product_locations.find((x) => x.location_id === l.id)
                    return (
                      <TableCell key={l.id} className="text-right tabular-nums">
                        {!pl || !pl.is_stocked ? (
                          <span className="text-xs text-muted-foreground">Not stocked</span>
                        ) : (
                          pl.par_level
                        )}
                      </TableCell>
                    )
                  })}
                  <TableCell>
                    <ProductStatusBadge status={p.status} />
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end gap-1">
                      <Button asChild size="icon" variant="ghost">
                        <Link href={`/admin/inventory/products/${p.id}`} aria-label={`History for ${p.name}`}>
                          <History className="h-4 w-4" aria-hidden="true" />
                        </Link>
                      </Button>
                      <Button size="icon" variant="ghost" onClick={() => setEditing(p)} aria-label={`Edit ${p.name}`}>
                        <Pencil className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      {editing ? (
        <ProductDialog
          key={editing === "new" ? "new" : editing.id}
          product={editing === "new" ? null : editing}
          locations={locations}
          vendors={vendors}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  )
}

function ProductDialog({
  product,
  locations,
  vendors,
  onClose,
}: {
  product: ProductRow | null
  locations: Location[]
  vendors: string[]
  onClose: () => void
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [form, setForm] = useState({
    sku: product?.sku ?? "",
    brand: product?.brand ?? "",
    name: product?.name ?? "",
    container_size: product?.container_size ?? "",
    units_per_case: String(product?.units_per_case ?? 1),
    vendor: product?.vendor ?? "",
    category: product?.category ?? ("Liquor" as BarCategory),
    status: product?.status ?? ("carry" as ProductStatus),
    notes: product?.notes ?? "",
  })
  const [pars, setPars] = useState(() =>
    locations.map((l) => {
      const pl = product?.bar_product_locations.find((x) => x.location_id === l.id)
      return {
        location_id: l.id,
        name: l.name,
        is_stocked: pl?.is_stocked ?? true,
        par_level: String(pl?.par_level ?? 0),
      }
    }),
  )

  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }))

  function submit(e: React.FormEvent) {
    e.preventDefault()
    startTransition(async () => {
      const result = await saveProduct({
        id: product?.id,
        ...form,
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
      toast.success(product ? "Product updated." : "Product added.")
      onClose()
      router.refresh()
    })
  }

  function remove() {
    if (!product) return
    startTransition(async () => {
      const result = await deleteProduct(product.id)
      if (!result?.ok) {
        toast.error(result?.error ?? "Could not delete product.")
        return
      }
      toast.success("Product deleted.")
      onClose()
      router.refresh()
    })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{product ? `Edit ${product.name}` : "Add product"}</DialogTitle>
            <DialogDescription>
              Changes apply to the next count. Counts already in progress keep the par they started with.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="p-brand" label="Brand">
              <Input id="p-brand" required maxLength={120} value={form.brand} onChange={set("brand")} />
            </Field>
            <Field id="p-name" label="Product name">
              <Input id="p-name" required maxLength={160} value={form.name} onChange={set("name")} />
            </Field>
            <Field id="p-sku" label="Item ID">
              <Input
                id="p-sku"
                required
                maxLength={40}
                className="font-mono uppercase"
                placeholder="HS-LQ-BRBN"
                value={form.sku}
                onChange={set("sku")}
              />
            </Field>
            <Field id="p-vendor" label="Vendor">
              <Input id="p-vendor" required maxLength={120} list="vendor-options" value={form.vendor} onChange={set("vendor")} />
              <datalist id="vendor-options">
                {vendors.map((v) => (
                  <option key={v} value={v} />
                ))}
              </datalist>
            </Field>
            <Field id="p-size" label="Container size">
              <Input id="p-size" required maxLength={40} placeholder="750 ML" value={form.container_size} onChange={set("container_size")} />
            </Field>
            <Field id="p-upc" label="Units per case">
              <Input id="p-upc" type="number" inputMode="numeric" required min={1} max={1000} value={form.units_per_case} onChange={set("units_per_case")} />
            </Field>
            <Field id="p-category" label="Category">
              <select id="p-category" className={SELECT_CLASS} value={form.category} onChange={set("category")}>
                {BAR_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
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
                <span className="min-w-28 flex-1 text-sm text-foreground">{p.name}</span>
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
                  onChange={(e) =>
                    setPars((all) => all.map((x, j) => (j === i ? { ...x, par_level: e.target.value } : x)))
                  }
                />
              </div>
            ))}
            {form.status !== "carry" ? (
              <p className="text-xs leading-relaxed text-muted-foreground">
                Discontinued items are never reordered. They stay on counts until a count records zero.
              </p>
            ) : null}
          </fieldset>

          <Field id="p-notes" label="Notes">
            <Textarea id="p-notes" rows={2} maxLength={1000} value={form.notes} onChange={set("notes")} />
          </Field>

          <DialogFooter className="gap-2 sm:justify-between">
            {product ? (
              <Button type="button" variant="ghost" className="text-destructive" onClick={remove} disabled={pending}>
                <Trash2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
                Delete
              </Button>
            ) : (
              <span />
            )}
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? "Saving…" : "Save product"}
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  )
}
