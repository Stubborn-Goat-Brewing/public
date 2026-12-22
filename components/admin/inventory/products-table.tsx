"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Layers, Pencil, Plus, Search, X } from "lucide-react"
import { BulkUpdateDialog, type StorageAreaOption } from "./bulk-update-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { ProductStatusBadge } from "./status-badge"
import type { CategoryOption } from "./item-setup-form"
import {
  ProductDetailsForm,
  type LocationOption,
  type ProductRow,
  type VendorOption,
} from "./product-details-form"
import { ORDER_UNIT_RULE_LABEL, sizeOptionsFrom, type ProductStatus } from "@/lib/inventory/format"

export type { ProductRow, VendorOption }

type Location = LocationOption

const SELECT_CLASS = "h-10 rounded-md border border-input bg-background px-3 text-sm text-foreground"

export function ProductsTable({
  products,
  locations,
  vendors,
  categories,
  areas,
  areaLinks,
}: {
  products: ProductRow[]
  locations: Location[]
  vendors: VendorOption[]
  categories: CategoryOption[]
  areas: StorageAreaOption[]
  areaLinks: { product_id: string; area_id: string }[]
}) {
  const router = useRouter()
  const [query, setQuery] = useState("")
  const [status, setStatus] = useState<"all" | ProductStatus>("carry")
  const [category, setCategory] = useState("all")
  const [adding, setAdding] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [bulkOpen, setBulkOpen] = useState(false)

  const areaMembership = useMemo(() => {
    const m = new Map<string, Set<string>>()
    for (const l of areaLinks) {
      if (!m.has(l.area_id)) m.set(l.area_id, new Set())
      m.get(l.area_id)!.add(l.product_id)
    }
    return m
  }, [areaLinks])

  const selectedProducts = useMemo(() => products.filter((p) => selected.has(p.id)), [products, selected])

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const brands = useMemo(() => [...new Set(products.map((p) => p.brand))].sort(), [products])
  const sizes = useMemo(() => sizeOptionsFrom(products.map((p) => p.container_size)), [products])

  const filtered = products.filter((p) => {
    if (status !== "all" && p.status !== status) return false
    if (category.startsWith("c:") && p.category_id !== Number(category.slice(2))) return false
    if (category.startsWith("s:") && p.subcategory_id !== Number(category.slice(2))) return false
    const q = query.trim().toLowerCase()
    return !q || `${p.sku} ${p.brand} ${p.name} ${p.vendor}`.toLowerCase().includes(q)
  })

  const allFilteredSelected = filtered.length > 0 && filtered.every((p) => selected.has(p.id))
  const someFilteredSelected = filtered.some((p) => selected.has(p.id))

  function toggleAllFiltered() {
    setSelected((prev) => {
      const next = new Set(prev)
      for (const p of filtered) {
        if (allFilteredSelected) next.delete(p.id)
        else next.add(p.id)
      }
      return next
    })
  }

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
        <select aria-label="Filter by category" className={SELECT_CLASS} value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="all">All categories</option>
          {categories.map((c) => (
            <optgroup key={c.id} label={c.name}>
              <option value={`c:${c.id}`}>All {c.name.toLowerCase()}</option>
              {c.subcategories.map((s) => (
                <option key={s.id} value={`s:${s.id}`}>
                  {s.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <Button onClick={() => setAdding(true)}>
          <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
          Add product
        </Button>
      </div>

      {selected.size > 0 ? (
        <div
          role="region"
          aria-label="Bulk actions"
          className="sticky top-2 z-10 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary/30 bg-primary/5 px-4 py-2"
        >
          <p className="text-sm font-medium text-foreground" aria-live="polite">
            {selected.size} {selected.size === 1 ? "product" : "products"} selected
            {selectedProducts.length - filtered.filter((p) => selected.has(p.id)).length > 0
              ? ` (${selectedProducts.length - filtered.filter((p) => selected.has(p.id)).length} hidden by filters)`
              : ""}
          </p>
          <div className="flex gap-2">
            <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>
              <X className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Clear
            </Button>
            <Button size="sm" onClick={() => setBulkOpen(true)}>
              <Layers className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Bulk update
            </Button>
          </div>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground" aria-live="polite">
          Showing {filtered.length} of {products.length} products. Select products to update them in bulk.
        </p>
      )}

      <div className="overflow-x-auto rounded-lg border border-border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10">
                <input
                  type="checkbox"
                  aria-label={allFilteredSelected ? "Deselect all shown products" : "Select all shown products"}
                  className="h-4 w-4 accent-primary"
                  checked={allFilteredSelected}
                  ref={(el) => {
                    if (el) el.indeterminate = someFilteredSelected && !allFilteredSelected
                  }}
                  onChange={toggleAllFiltered}
                  disabled={filtered.length === 0}
                />
              </TableHead>
              <TableHead>Product</TableHead>
              <TableHead>Category</TableHead>
              <TableHead>Vendor</TableHead>
              <TableHead className="text-right">Units/case</TableHead>
              <TableHead className="whitespace-nowrap">Order by</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.length === 0 ? (
              <TableRow>
                <TableCell colSpan={8} className="py-8 text-center text-muted-foreground">
                  No products match.
                </TableCell>
              </TableRow>
            ) : (
              filtered.map((p) => (
                <TableRow key={p.id} data-state={selected.has(p.id) ? "selected" : undefined}>
                  <TableCell>
                    <input
                      type="checkbox"
                      aria-label={`Select ${p.brand} ${p.name}`}
                      className="h-4 w-4 accent-primary"
                      checked={selected.has(p.id)}
                      onChange={() => toggle(p.id)}
                    />
                  </TableCell>
                  <TableCell>
                    <span className="font-medium text-foreground">{p.name}</span>
                    <span className="block text-xs leading-relaxed text-muted-foreground">{p.brand}</span>
                    <span className="block text-xs leading-relaxed text-muted-foreground">{p.container_size}</span>
                    <span className="block font-mono text-xs leading-relaxed text-muted-foreground">{p.sku}</span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{p.category}</TableCell>
                  <TableCell>
                    <Link
                      href={`/admin/inventory/vendors/${p.vendor_id}`}
                      className="text-foreground underline-offset-4 hover:underline"
                    >
                      {p.vendor}
                    </Link>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{p.units_per_case}</TableCell>
                  <TableCell className="whitespace-nowrap text-sm">
                    {p.units_per_case <= 1 ? ORDER_UNIT_RULE_LABEL.each : ORDER_UNIT_RULE_LABEL[p.order_unit]}
                  </TableCell>
                  <TableCell>
                    <ProductStatusBadge status={p.status} />
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end">
                      <Button asChild size="icon" variant="ghost">
                        <Link href={`/admin/inventory/products/${p.id}`} aria-label={`Edit ${p.name}`}>
                          <Pencil className="h-4 w-4" aria-hidden="true" />
                        </Link>
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <BulkUpdateDialog
        open={bulkOpen}
        onOpenChange={setBulkOpen}
        products={selectedProducts}
        locations={locations}
        areas={areas}
        areaMembership={areaMembership}
        onApplied={() => {
          setBulkOpen(false)
          setSelected(new Set())
          router.refresh()
        }}
      />

      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Add product</DialogTitle>
            <DialogDescription>
              Enter the product details and item setup. Pack sizes, storage areas, and vendor item codes are added on
              the product page once it exists.
            </DialogDescription>
          </DialogHeader>
          {adding ? (
            <ProductDetailsForm
              product={null}
              locations={locations}
              vendors={vendors}
              brands={brands}
              sizes={sizes}
              setupCategories={categories}
              onCancel={() => setAdding(false)}
              onSaved={() => setAdding(false)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  )
}

