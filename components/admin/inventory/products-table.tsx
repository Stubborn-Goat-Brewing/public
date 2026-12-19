"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import { Pencil, Plus, Search } from "lucide-react"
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
}: {
  products: ProductRow[]
  locations: Location[]
  vendors: VendorOption[]
  categories: CategoryOption[]
}) {
  const [query, setQuery] = useState("")
  const [status, setStatus] = useState<"all" | ProductStatus>("carry")
  const [category, setCategory] = useState("all")
  const [adding, setAdding] = useState(false)

  const brands = useMemo(() => [...new Set(products.map((p) => p.brand))].sort(), [products])
  const sizes = useMemo(() => sizeOptionsFrom(products.map((p) => p.container_size)), [products])

  const filtered = products.filter((p) => {
    if (status !== "all" && p.status !== status) return false
    if (category.startsWith("c:") && p.category_id !== Number(category.slice(2))) return false
    if (category.startsWith("s:") && p.subcategory_id !== Number(category.slice(2))) return false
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
              <TableHead className="whitespace-nowrap">Order by</TableHead>
              {locations.map((l) => (
                <TableHead key={l.id} className="whitespace-nowrap text-right">
                  Par · {l.name}
                  {l.is_active ? null : <span className="block text-xs font-normal text-muted-foreground">Inactive</span>}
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
                <TableCell colSpan={7 + locations.length} className="py-8 text-center text-muted-foreground">
                  No products match.
                </TableCell>
              </TableRow>
            ) : (
              filtered.map((p) => (
                <TableRow key={p.id}>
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

