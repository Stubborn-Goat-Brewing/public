import Link from "next/link"
import { notFound } from "next/navigation"
import { requireAdmin } from "@/lib/admin/guard"
import { AdminShell } from "@/components/admin/admin-shell"
import { InventoryHeader } from "@/components/admin/inventory/inventory-subnav"
import { OrderStatusBadge, ProductStatusBadge } from "@/components/admin/inventory/status-badge"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatCountDate, formatDate, formatDateTime, type OrderStatus } from "@/lib/inventory/format"
import { VendorItemsEditor, type VendorItemRow } from "@/components/admin/inventory/vendor-items-editor"
import { ProductPriceHistory, type PriceHistoryRow } from "@/components/admin/inventory/product-price-history"
import { num } from "@/lib/inventory/invoices"

export const metadata = {
  title: "Product History | Admin",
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
    .from("bar_products")
    .select("id, sku, brand, name, container_size, units_per_case, vendor, vendor_id, status")
    .eq("id", id)
    .maybeSingle()
  if (!product) notFound()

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
      .select("ordered_qty, ordered_at, received_qty, received_at, purchase_orders!inner(id, order_number, status, location_id)")
      .eq("product_id", id)
      .limit(500),
    supabase.from("locations").select("id, name"),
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
    supabase.from("vendors").select("id, name").order("name"),
  ])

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
  const prices: PriceHistoryRow[] = (priceRows ?? []).map((p) => ({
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
  const counts = ((countLines ?? []) as unknown as CountHistory[]).sort((a, b) =>
    b.inventory_counts.count_date.localeCompare(a.inventory_counts.count_date),
  )
  const orders = ((orderLines ?? []) as unknown as OrderHistory[]).sort((a, b) =>
    (b.ordered_at ?? "").localeCompare(a.ordered_at ?? ""),
  )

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
        actions={<ProductStatusBadge status={product.status} />}
      />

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
          <ProductPriceHistory rows={prices} />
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
                  orders.map((o, i) => (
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
                        {o.ordered_qty ?? "—"}
                        <span className="block text-xs text-muted-foreground">{formatDate(o.ordered_at)}</span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap tabular-nums">
                        {o.received_qty ?? "—"}
                        <span className="block text-xs text-muted-foreground">{formatDateTime(o.received_at)}</span>
                      </TableCell>
                      <TableCell>
                        <OrderStatusBadge status={o.purchase_orders.status} />
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </section>
      </div>
    </AdminShell>
  )
}
