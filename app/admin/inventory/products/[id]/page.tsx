import Link from "next/link"
import { notFound } from "next/navigation"
import { requireAdmin } from "@/lib/admin/guard"
import { AdminShell } from "@/components/admin/admin-shell"
import { InventoryHeader } from "@/components/admin/inventory/inventory-subnav"
import { OrderStatusBadge, ProductStatusBadge } from "@/components/admin/inventory/status-badge"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatCountDate, formatDate, formatDateTime, sizeOptionsFrom, type OrderStatus } from "@/lib/inventory/format"
import { VendorItemsEditor, type VendorItemRow } from "@/components/admin/inventory/vendor-items-editor"
import { ProductPriceHistory, type PriceHistoryRow } from "@/components/admin/inventory/product-price-history"
import { num } from "@/lib/inventory/invoices"
import { ItemSetupForm, type CategoryOption } from "@/components/admin/inventory/item-setup-form"
import { ItemUnitsEditor, type ItemUnitRow } from "@/components/admin/inventory/item-units-editor"
import { ItemAreasEditor, type AreaOption, type ItemAreaRow } from "@/components/admin/inventory/item-areas-editor"
import { UNIT_CATALOG, displayUnitOf, isBaseUnit, type BaseUnit } from "@/lib/inventory/units"
import { orderedUnit } from "@/lib/inventory/reports"
import {
  ProductDetailsForm,
  type LocationOption,
  type ProductRow,
  type VendorOption,
} from "@/components/admin/inventory/product-details-form"

export const metadata = {
  title: "Edit Product | Admin",
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

interface CountHistory {
  on_hand: number | null
  on_order: number
  par_level: number
  inventory_counts: {
    id: string
    location_id: number
    count_date: string
    submitted_at: string | null
    status: string
    source: string
  }
}

interface OrderHistory {
  id: string
  ordered_unit: string | null
  units_per_case: number | null
  unit_factor: number | null
  purchase_unit_name: string | null
  ordered_qty_base: number | null
  ordered_qty: number | null
  ordered_at: string | null
  received_qty: number | null
  received_at: string | null
  purchase_orders: { id: string; order_number: number; status: OrderStatus; location_id: number }
}

export default async function ProductHistoryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const { email, supabase } = await requireAdmin("inventory.manage")

  const { data: product } = await supabase
    .from("products")
    .select(
      "id, sku, brand, name, container_size, units_per_case, order_unit, category, notes, product_locations(location_id, is_stocked, par_level), vendor, vendor_id, status, category_id, subcategory_id, item_kind, base_unit, count_method, count_unit_id, count_frequency, is_perishable, track_received_date, track_opened_date, track_expiry_date, shelf_life_days_after_receipt, shelf_life_days_after_opening, expiry_warning_days, barcode, grams_per_ml",
    )
    .eq("id", id)
    .maybeSingle()
  if (!product) notFound()

  const [
    { data: setupCats },
    { data: setupSubs },
    { data: unitRows },
    { data: areaRows },
    { data: itemAreaRows },
    { count: movementCount },
  ] = await Promise.all([
    supabase.from("inventory_categories").select("id, name, default_frequency, is_active").order("name"),
    supabase
      .from("inventory_subcategories")
      .select("id, category_id, name, code, is_active, frequency_override")
      .order("name"),
    supabase
      .from("item_units")
      .select("id, name, factor, is_purchase_unit, is_count_unit, weight_unit, tare_weight, full_weight, sort_order")
      .eq("product_id", id)
      .order("sort_order"),
    supabase.from("storage_areas").select("id, name, location_id, is_active, sort_order").order("sort_order"),
    supabase.from("item_storage_areas").select("area_id, shelf_order, station_target_base").eq("product_id", id),
    supabase.from("stock_movements").select("id", { count: "exact", head: true }).eq("product_id", id),
  ])

  const [
    { data: countLines },
    { data: orderLines },
    { data: locations },
    { data: vendorItemRows },
    { data: priceRows },
    { data: vendors },
  ] = await Promise.all([
    supabase
      .from("inventory_count_lines")
      .select("on_hand, on_order, par_level, inventory_counts!inner(id, location_id, count_date, submitted_at, status, source)")
      .eq("product_id", id)
      .eq("inventory_counts.status", "submitted")
      .limit(500),
    supabase
      .from("purchase_order_lines")
      .select(
        "id, ordered_unit, units_per_case, unit_factor, purchase_unit_name, ordered_qty_base, ordered_qty, ordered_at, received_qty, received_at, purchase_orders!inner(id, order_number, status, location_id)",
      )
      .eq("product_id", id)
      .limit(500),
    supabase.from("locations").select("id, name, is_active").order("sort_order"),
    supabase
      .from("vendor_products")
      .select("id, vendor_id, vendor_item_code, notes, vendors(name)")
      .eq("product_id", id),
    supabase
      .from("product_price_history")
      .select(
        "id, vendor_id, invoice_id, invoice_date, vendor_item_code, unit, quantity, unit_price, units_per_case, cost_per_each, created_at, vendors(name), invoices(invoice_number)",
      )
      .eq("product_id", id)
      .order("invoice_date", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(500),
    supabase.from("vendors").select("id, name, code, is_active").order("name"),
  ])
  const { data: catalogRows } = await supabase.from("products").select("brand, container_size")
  const brandOptions = [...new Set((catalogRows ?? []).map((r) => r.brand as string).filter(Boolean))].sort()
  const sizeOptions = sizeOptionsFrom((catalogRows ?? []).map((r) => r.container_size as string))

  const relName = (rel: unknown, key: string) =>
    ((Array.isArray(rel) ? rel[0] : rel) as Record<string, string | null> | null)?.[key] ?? null
  const vendorItems: VendorItemRow[] = (vendorItemRows ?? [])
    .map((v) => ({
      id: v.id,
      vendor_id: v.vendor_id,
      vendor_name: relName(v.vendors, "name") ?? "Vendor",
      vendor_item_code: v.vendor_item_code,
      notes: v.notes,
    }))
    .sort((a, b) =>
      a.vendor_id === product.vendor_id ? -1 : b.vendor_id === product.vendor_id ? 1 : a.vendor_name.localeCompare(b.vendor_name),
    )
  // Mirrors public._legacy_each_factor: how many base units one invoiced "each" holds.
  const buyPack = (unitRows ?? [])
    .filter((u) => u.is_purchase_unit)
    .sort((a, b) => Number(b.factor) - Number(a.factor))[0]
  const smallestCountPack = (unitRows ?? [])
    .filter((u) => u.is_count_unit)
    .sort((a, b) => Number(a.factor) - Number(b.factor))[0]
  const basePerEach = (unitsPerCase: number | null) => {
    if (product.base_unit === "each") return 1
    if (buyPack && unitsPerCase) return Number(buyPack.factor) / unitsPerCase
    if (smallestCountPack) return Number(smallestCountPack.factor)
    return 1
  }
  const prices: PriceHistoryRow[] = (priceRows ?? []).map((p) => ({
    cost_per_base: (num(p.cost_per_each) ?? 0) / (basePerEach(p.units_per_case) || 1),
    id: p.id,
    vendor_id: p.vendor_id,
    vendor_name: relName(p.vendors, "name") ?? "Vendor",
    invoice_id: p.invoice_id,
    invoice_number: relName(p.invoices, "invoice_number"),
    invoice_date: p.invoice_date,
    vendor_item_code: p.vendor_item_code,
    unit: p.unit,
    quantity: num(p.quantity),
    unit_price: num(p.unit_price) ?? 0,
    units_per_case: p.units_per_case,
    cost_per_each: num(p.cost_per_each) ?? 0,
  }))

  const locationName = new Map((locations ?? []).map((l) => [l.id as number, l.name as string]))

  const baseUnit = (isBaseUnit(product.base_unit) ? product.base_unit : "each") as BaseUnit
  const categoryOptions: CategoryOption[] = (setupCats ?? []).map((c) => ({
    id: c.id,
    name: c.name,
    default_frequency: c.default_frequency,
    is_active: c.is_active,
    subcategories: (setupSubs ?? []).filter((s) => s.category_id === c.id),
  }))
  const itemUnits: ItemUnitRow[] = (unitRows ?? []).map((u) => ({
    ...u,
    factor: Number(u.factor),
    tare_weight: num(u.tare_weight),
    full_weight: num(u.full_weight),
  }))
  const areaOptions: AreaOption[] = (areaRows ?? []).map((a) => ({
    id: a.id,
    name: a.name,
    location_id: a.location_id,
    location_name: locationName.get(a.location_id) ?? "Site",
    is_active: a.is_active,
  }))
  const itemAreas: ItemAreaRow[] = (itemAreaRows ?? []).map((a) => ({
    area_id: a.area_id,
    shelf_order: a.shelf_order,
    station_target_base: num(a.station_target_base),
  }))
  const counts = ((countLines ?? []) as unknown as CountHistory[]).sort((a, b) =>
    b.inventory_counts.count_date.localeCompare(a.inventory_counts.count_date),
  )
  const orders = ((orderLines ?? []) as unknown as OrderHistory[]).sort((a, b) =>
    (b.ordered_at ?? "").localeCompare(a.ordered_at ?? ""),
  )

  const { data: lineStatus } = orders.length
    ? await supabase
        .from("po_line_status")
        .select("line_id, ordered_base, received_base")
        .in(
          "line_id",
          orders.map((o) => o.id),
        )
    : { data: [] }
  const baseByLine = new Map(
    (lineStatus ?? []).map((s) => [s.line_id as string, { ordered: Number(s.ordered_base), received: Number(s.received_base) }]),
  )
  const orderQty = (o: OrderHistory) => {
    const base = baseByLine.get(o.id)
    if (!base || !(base.ordered > 0)) return null
    const u = orderedUnit(o, base.ordered, UNIT_CATALOG[baseUnit].label)
    const fmt = (v: number) => Math.round((v / u.factor) * 100) / 100
    return { ordered: fmt(base.ordered), received: fmt(base.received), unit: u.label }
  }

  // Estimated usage between consecutive counts at a location:
  // previous on-hand + received in between - current on-hand. Only meaningful
  // when receipts were tracked, so intervals touching imported counts are skipped.
  const usage = new Map<string, number | null>()
  const byLocation = new Map<number, CountHistory[]>()
  for (const c of counts) {
    const list = byLocation.get(c.inventory_counts.location_id) ?? []
    list.push(c)
    byLocation.set(c.inventory_counts.location_id, list)
  }
  for (const [locationId, list] of byLocation) {
    for (let i = 0; i < list.length - 1; i++) {
      const cur = list[i]
      const prev = list[i + 1]
      if (cur.inventory_counts.source !== "app" || prev.inventory_counts.source !== "app") {
        usage.set(cur.inventory_counts.id, null)
        continue
      }
      const from = prev.inventory_counts.submitted_at ?? ""
      const to = cur.inventory_counts.submitted_at ?? ""
      const received = orders
        .filter(
          (o) =>
            o.purchase_orders.location_id === locationId &&
            o.received_at &&
            o.received_at > from &&
            o.received_at <= to,
        )
        .reduce((s, o) => s + (o.received_qty ?? 0), 0)
      usage.set(cur.inventory_counts.id, (prev.on_hand ?? 0) + received - (cur.on_hand ?? 0))
    }
  }

  return (
    <AdminShell email={email}>
      <InventoryHeader
        title={`${product.brand} ${product.name}`}
        description={
          <>
            {product.container_size} · {product.units_per_case}/case ·{" "}
            <Link href={`/admin/inventory/vendors/${product.vendor_id}`} className="underline-offset-4 hover:underline">
              {product.vendor}
            </Link>{" "}
            ·{" "}
            <span className="font-mono">{product.sku}</span>
          </>
        }
        actions={
          <div className="flex items-center gap-3">
            <Link
              href="/admin/inventory/stock"
              className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
              title="Find this item on the Stock page and choose Waste, spoilage, or loss"
            >
              Log waste
            </Link>
            <ProductStatusBadge status={product.status} />
          </div>
        }
      />

      <section aria-labelledby="details-heading" className="mb-10 flex flex-col gap-3">
        <div>
          <h2 id="details-heading" className="text-lg font-semibold text-foreground">
            Details
          </h2>
          <p className="text-pretty text-sm leading-relaxed text-muted-foreground">
            Vendor, packaging, status, and par levels. Changes apply to the next count; counts in progress keep the par
            they started with.
          </p>
        </div>
        <div className="rounded-lg border border-border p-4">
          <ProductDetailsForm
            product={product as unknown as ProductRow}
            locations={(locations ?? []) as LocationOption[]}
            vendors={(vendors ?? []) as VendorOption[]}
            brands={brandOptions}
            sizes={sizeOptions}
            subcategoryCode={(setupSubs ?? []).find((s) => s.id === product.subcategory_id)?.code}
          />
        </div>
      </section>

      <section aria-labelledby="setup-heading" className="mb-10 flex flex-col gap-3">
        <div>
          <h2 id="setup-heading" className="text-lg font-semibold text-foreground">
            Item setup
          </h2>
          <p className="text-pretty text-sm leading-relaxed text-muted-foreground">
            How this item is classified, counted, and dated. Categories and storage areas are managed in{" "}
            <Link href="/admin/inventory/setup" className="text-foreground underline underline-offset-4">
              Setup
            </Link>
            .
          </p>
        </div>
        <ItemSetupForm
          baseUnitLocked={(movementCount ?? 0) > 0}
          categories={categoryOptions}
          units={itemUnits}
          initial={{
            productId: product.id,
            categoryId: product.category_id,
            subcategoryId: product.subcategory_id,
            itemKind: product.item_kind,
            baseUnit,
            countMethod: product.count_method,
            countUnitId: product.count_unit_id,
            countFrequency: product.count_frequency,
            isPerishable: product.is_perishable,
            trackReceivedDate: product.track_received_date,
            trackOpenedDate: product.track_opened_date,
            trackExpiryDate: product.track_expiry_date,
            shelfLifeDaysAfterReceipt: product.shelf_life_days_after_receipt,
            shelfLifeDaysAfterOpening: product.shelf_life_days_after_opening,
            expiryWarningDays: product.expiry_warning_days,
            barcode: product.barcode,
            gramsPerMl: num(product.grams_per_ml),
          }}
        />
        {baseUnit !== "each" && !buyPack ? (
          <p
            role="status"
            className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm leading-relaxed text-foreground"
          >
            {
              "No pack is marked \"Buy in\" yet. Invoice prices for this item can't be converted to a cost per "
            }
            {UNIT_CATALOG[baseUnit].label}
            {" until you add the pack you order (bag, jug, case) below and mark it \"Buy in\"."}
          </p>
        ) : null}
        <div className="mt-4 grid gap-8 lg:grid-cols-2">
          <div className="flex flex-col gap-3">
            <div>
              <h3 className="font-medium text-foreground">Units and conversions</h3>
              <p className="text-pretty text-sm leading-relaxed text-muted-foreground">
                Packs and containers you count or buy in, with how many {UNIT_CATALOG[baseUnit].label} each holds.
              </p>
            </div>
            <ItemUnitsEditor productId={product.id} baseUnit={baseUnit} units={itemUnits} />
          </div>
          <div className="flex flex-col gap-3">
            <div>
              <h3 className="font-medium text-foreground">Storage areas</h3>
              <p className="text-pretty text-sm leading-relaxed text-muted-foreground">
                Where it&apos;s kept at each site, its place on the shelf, and an optional station target.
              </p>
            </div>
            <ItemAreasEditor
              productId={product.id}
              baseLabel={UNIT_CATALOG[baseUnit].label}
              displayUnit={displayUnitOf({
                baseUnit,
                units: itemUnits,
                countUnitName: itemUnits.find((u) => u.id === product.count_unit_id)?.name,
              })}
              areas={areaOptions}
              assigned={itemAreas}
            />
          </div>
        </div>
      </section>

      <div className="mb-8 grid gap-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <section aria-labelledby="vendors-heading" className="flex flex-col gap-3">
          <div>
            <h2 id="vendors-heading" className="text-lg font-semibold text-foreground">
              Vendors &amp; item numbers
            </h2>
            <p className="text-pretty text-sm leading-relaxed text-muted-foreground">
              Each vendor&apos;s item number for this product. Invoices use these to match lines automatically, and
              new numbers are saved when an invoice is approved.
            </p>
          </div>
          <VendorItemsEditor
            productId={product.id}
            currentVendorId={product.vendor_id}
            items={vendorItems}
            vendors={(vendors ?? []) as { id: string; name: string }[]}
          />
        </section>
        <section aria-labelledby="prices-heading" className="flex flex-col gap-3">
          <h2 id="prices-heading" className="text-lg font-semibold text-foreground">
            Price history
          </h2>
          <ProductPriceHistory
            rows={prices}
            baseLabel={baseUnit === "each" ? null : UNIT_CATALOG[baseUnit].label}
            hasBuyPack={baseUnit === "each" || Boolean(buyPack)}
          />
        </section>
      </div>

      <div className="grid gap-8 lg:grid-cols-2">
        <section aria-labelledby="counts-heading">
          <h2 id="counts-heading" className="mb-3 text-lg font-semibold text-foreground">
            Count history
          </h2>
          <div className="overflow-x-auto rounded-lg border border-border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Location</TableHead>
                  <TableHead className="text-right">Par</TableHead>
                  <TableHead className="text-right">On hand</TableHead>
                  <TableHead className="text-right">Est. usage</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {counts.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="py-6 text-center text-muted-foreground">
                      Not counted yet.
                    </TableCell>
                  </TableRow>
                ) : (
                  counts.map((c) => {
                    const u = usage.get(c.inventory_counts.id)
                    return (
                      <TableRow key={c.inventory_counts.id}>
                        <TableCell className="whitespace-nowrap">
                          <Link
                            href={`/admin/inventory/counts/${c.inventory_counts.id}`}
                            className="text-foreground underline-offset-4 hover:underline"
                          >
                            {formatCountDate(c.inventory_counts.count_date)}
                          </Link>
                        </TableCell>
                        <TableCell>{locationName.get(c.inventory_counts.location_id) ?? "—"}</TableCell>
                        <TableCell className="text-right tabular-nums">{c.par_level}</TableCell>
                        <TableCell className="text-right tabular-nums">{c.on_hand ?? "—"}</TableCell>
                        <TableCell className="text-right tabular-nums text-muted-foreground">
                          {u === undefined || u === null ? "—" : u}
                        </TableCell>
                      </TableRow>
                    )
                  })
                )}
              </TableBody>
            </Table>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            Est. usage = previous count + received since − this count. Shown once two consecutive counts are
            done in this system, so it can be compared with sales.
          </p>
        </section>

        <section aria-labelledby="orders-heading">
          <h2 id="orders-heading" className="mb-3 text-lg font-semibold text-foreground">
            Order history
          </h2>
          <div className="overflow-x-auto rounded-lg border border-border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Order</TableHead>
                  <TableHead>Ordered</TableHead>
                  <TableHead>Received</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {orders.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={4} className="py-6 text-center text-muted-foreground">
                      No orders yet.
                    </TableCell>
                  </TableRow>
                ) : (
                  orders.map((o, i) => {
                    const q = orderQty(o)
                    const hasReceipt = o.received_at !== null || o.received_qty !== null
                    return (
                    <TableRow key={`${o.purchase_orders.id}-${i}`}>
                      <TableCell className="whitespace-nowrap">
                        <Link
                          href={`/admin/inventory/orders/${o.purchase_orders.id}`}
                          className="text-foreground underline-offset-4 hover:underline"
                        >
                          #{o.purchase_orders.order_number}
                        </Link>
                        <span className="block text-xs text-muted-foreground">
                          {locationName.get(o.purchase_orders.location_id)}
                        </span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap tabular-nums">
                        {q ? `${q.ordered} ${q.unit}` : (o.ordered_qty ?? "—")}
                        <span className="block text-xs text-muted-foreground">{formatDate(o.ordered_at)}</span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap tabular-nums">
                        {q && hasReceipt ? `${q.received} ${q.unit}` : (o.received_qty ?? "—")}
                        <span className="block text-xs text-muted-foreground">{formatDateTime(o.received_at)}</span>
                      </TableCell>
                      <TableCell>
                        <OrderStatusBadge status={o.purchase_orders.status} />
                      </TableCell>
                    </TableRow>
                    )
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </section>
      </div>
    </AdminShell>
  )
}
