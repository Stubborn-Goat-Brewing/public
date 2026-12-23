import Link from "next/link"
import { requireAdmin } from "@/lib/admin/guard"
import { AdminShell } from "@/components/admin/admin-shell"
import { InventoryHeader } from "@/components/admin/inventory/inventory-subnav"
import { OrderStatusBadge } from "@/components/admin/inventory/status-badge"
import { OrdersFilters } from "@/components/admin/inventory/orders-filters"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Button } from "@/components/ui/button"
import { formatCountDate, formatDateTime, type OrderStatus } from "@/lib/inventory/format"
import { OrderImportUploadDialog } from "@/components/admin/inventory/order-import-upload-dialog"
import { ORDER_IMPORT_STATUS_LABEL, type OrderImportStatus } from "@/lib/inventory/order-import"

export const metadata = {
  title: "Orders | Admin",
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

const FILTERS = [
  { value: "active", label: "In progress" },
  { value: "closed", label: "Closed" },
  { value: "canceled", label: "Canceled" },
  { value: "all", label: "All" },
] as const

interface OrderRow {
  id: string
  order_number: number
  status: OrderStatus
  order_version: number
  vendors: { name: string } | { name: string }[] | null
  location_id: number
  created_at: string
  ordering_completed_at: string | null
  closed_at: string | null
  inventory_counts: { count_date: string } | { count_date: string }[] | null
  purchase_order_lines: {
    ordered_qty: number | null
    ordered_unit: "case" | "each" | null
    units_per_case: number | null
    received_qty: number | null
    received_at: string | null
  }[]
}

function unitTotals(lines: OrderRow["purchase_order_lines"]) {
  const totals = { orderedCases: 0, receivedCases: 0, orderedEach: 0, receivedEach: 0 }
  for (const line of lines) {
    if (!line.ordered_qty) continue
    if (line.ordered_unit === "case") {
      const perCase = Math.max(line.units_per_case ?? 1, 1)
      totals.orderedCases += line.ordered_qty / perCase
      totals.receivedCases += (line.received_qty ?? 0) / perCase
    } else {
      totals.orderedEach += line.ordered_qty
      totals.receivedEach += line.received_qty ?? 0
    }
  }
  return totals
}

function formatQty(n: number) {
  return Number.isInteger(n) ? String(n) : n.toFixed(1)
}

export default async function OrdersPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; location?: string }>
}) {
  const { email, supabase } = await requireAdmin("orders.manage")
  const { status, location } = await searchParams
  const filter = FILTERS.find((f) => f.value === status)?.value ?? "active"

  const { data: locations } = await supabase.from("locations").select("id, name").order("sort_order")
  const locationList = (locations ?? []) as { id: number; name: string }[]
  const requestedLocation = Number(location)
  const locationFilter = locationList.some((l) => l.id === requestedLocation) ? requestedLocation : null

  let query = supabase
    .from("purchase_orders")
    .select(
      "id, order_number, status, order_version, location_id, created_at, ordering_completed_at, closed_at, vendors(name), inventory_counts(count_date), purchase_order_lines(ordered_qty, ordered_unit, units_per_case, received_qty, received_at)",
    )
    .order("created_at", { ascending: false })
    .limit(200)
  if (filter === "active") query = query.in("status", ["open", "ordered"])
  if (filter === "closed") query = query.eq("status", "closed")
  if (filter === "canceled") query = query.eq("status", "canceled")
  if (locationFilter != null) query = query.eq("location_id", locationFilter)

  const { data, error } = await query
  const orders = (data ?? []) as OrderRow[]
  const locationName = new Map(locationList.map((l) => [l.id, l.name]))

  const v2Ids = orders.filter((o) => o.order_version === 2).map((o) => o.id)
  const [{ data: vendorRows }, { data: pendingRows }, { data: importedRows }] = await Promise.all([
    supabase.from("vendors").select("id, name").order("name"),
    supabase
      .from("order_imports")
      .select("id, status, file_name, created_at, location_id, vendors(name)")
      .neq("status", "imported")
      .order("created_at", { ascending: false })
      .limit(50),
    v2Ids.length
      ? supabase.from("order_imports").select("purchase_order_id").in("purchase_order_id", v2Ids)
      : Promise.resolve({ data: [] as { purchase_order_id: string }[] }),
  ])
  const pendingImports = (pendingRows ?? []) as {
    id: string
    status: OrderImportStatus
    file_name: string
    created_at: string
    location_id: number
    vendors: { name: string } | { name: string }[] | null
  }[]
  const importedOrderIds = new Set((importedRows ?? []).map((r) => r.purchase_order_id as string))

  const progress = new Map<string, { lines: number; done: number; received: boolean }>()
  if (v2Ids.length > 0) {
    const { data: statusRows } = await supabase
      .from("po_line_status")
      .select("purchase_order_id, received_base, outstanding_base")
      .in("purchase_order_id", v2Ids)
    for (const s of statusRows ?? []) {
      const p = progress.get(s.purchase_order_id) ?? { lines: 0, done: 0, received: false }
      p.lines += 1
      if (Number(s.outstanding_base) <= 0) p.done += 1
      if (Number(s.received_base) > 0) p.received = true
      progress.set(s.purchase_order_id, p)
    }
  }

  return (
    <AdminShell email={email}>
      <InventoryHeader
        title="Orders"
        description="Build orders from suggestions, one per supplier. Older orders created from a count still open as order sheets."
        actions={
          <div className="flex flex-wrap gap-2">
            <OrderImportUploadDialog
              vendors={(vendorRows ?? []) as { id: string; name: string }[]}
              locations={locationList}
              defaultLocationId={locationFilter}
            />
            <Button asChild>
              <Link href="/admin/inventory/orders/suggestions">Order suggestions</Link>
            </Button>
          </div>
        }
      />

      {pendingImports.length ? (
        <section aria-labelledby="pending-imports-heading" className="mb-6 rounded-lg border border-border bg-card p-4">
          <h2 id="pending-imports-heading" className="text-sm font-semibold text-foreground">
            Uploaded orders to review
          </h2>
          <ul className="mt-2 flex flex-col divide-y divide-border">
            {pendingImports.map((imp) => {
              const vendor = Array.isArray(imp.vendors) ? imp.vendors[0] : imp.vendors
              return (
                <li key={imp.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <Link
                    href={`/admin/inventory/order-imports/${imp.id}`}
                    className="font-medium text-foreground underline-offset-4 hover:underline"
                  >
                    {vendor?.name ?? "Unknown vendor"}
                    <span className="ml-2 font-normal text-muted-foreground">{imp.file_name}</span>
                  </Link>
                  <span className="text-xs text-muted-foreground">
                    {`${locationName.get(imp.location_id) ?? "—"} · ${formatDateTime(imp.created_at)} · ${ORDER_IMPORT_STATUS_LABEL[imp.status]}`}
                  </span>
                </li>
              )
            })}
          </ul>
        </section>
      ) : null}

      <OrdersFilters statusOptions={FILTERS} status={filter} locations={locationList} location={locationFilter} />

      {error ? (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
          Could not load orders: {error.message}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Order</TableHead>
                <TableHead>Location</TableHead>
                <TableHead>From count</TableHead>
                <TableHead className="text-right">Items</TableHead>
                <TableHead className="text-right">Ordered / received</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {orders.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">
                    No orders here yet.
                  </TableCell>
                </TableRow>
              ) : (
                orders.map((order) => {
                  const count = Array.isArray(order.inventory_counts) ? order.inventory_counts[0] : order.inventory_counts
                  const totals = unitTotals(order.purchase_order_lines)
                  const isV2 = order.order_version === 2
                  const vendor = Array.isArray(order.vendors) ? order.vendors[0] : order.vendors
                  const p = progress.get(order.id)
                  return (
                    <TableRow key={order.id}>
                      <TableCell className="whitespace-nowrap">
                        <Link href={`/admin/inventory/orders/${order.id}`} className="font-medium text-foreground underline-offset-4 hover:underline">
                          #{order.order_number}
                        </Link>
                        {isV2 && vendor ? <span className="block text-sm text-foreground">{vendor.name}</span> : null}
                        <span className="block text-xs text-muted-foreground">{formatDateTime(order.created_at)}</span>
                      </TableCell>
                      <TableCell>{locationName.get(order.location_id) ?? "—"}</TableCell>
                      <TableCell className="whitespace-nowrap">{importedOrderIds.has(order.id) ? "Uploaded" : isV2 ? "Suggestions" : formatCountDate(count?.count_date)}</TableCell>
                      <TableCell className="text-right tabular-nums">{order.purchase_order_lines.length}</TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums">
                        {isV2 ? (
                          order.status === "open" || order.status === "canceled" ? (
                            "—"
                          ) : (
                            <span>
                              {p?.done ?? 0} of {p?.lines ?? 0}{" "}
                              <span className="text-xs text-muted-foreground">lines done</span>
                            </span>
                          )
                        ) : (
                          <>
                            <span className="block">
                              {formatQty(totals.orderedCases)} / {formatQty(totals.receivedCases)}{" "}
                              <span className="text-xs text-muted-foreground">cs</span>
                            </span>
                            <span className="block">
                              {formatQty(totals.orderedEach)} / {formatQty(totals.receivedEach)}{" "}
                              <span className="text-xs text-muted-foreground">ea</span>
                            </span>
                          </>
                        )}
                      </TableCell>
                      <TableCell>
                        <OrderStatusBadge
                          status={order.status}
                          version={order.order_version}
                          partial={isV2 && order.status === "ordered" && Boolean(p?.received)}
                        />
                      </TableCell>
                    </TableRow>
                  )
                })
              )}
            </TableBody>
          </Table>
        </div>
      )}
    </AdminShell>
  )
}
