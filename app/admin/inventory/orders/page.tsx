import Link from "next/link"
import { requireAdmin } from "@/lib/admin/guard"
import { AdminShell } from "@/components/admin/admin-shell"
import { InventoryHeader } from "@/components/admin/inventory/inventory-subnav"
import { OrderStatusBadge } from "@/components/admin/inventory/status-badge"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatCountDate, formatDateTime, type OrderStatus } from "@/lib/inventory/format"
import { cn } from "@/lib/utils"

export const metadata = {
  title: "Orders | Admin",
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

const FILTERS = [
  { value: "active", label: "In progress" },
  { value: "closed", label: "Closed" },
  { value: "all", label: "All" },
] as const

interface OrderRow {
  id: string
  order_number: number
  status: OrderStatus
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

function ordersHref(status: string, location: number | null) {
  const params = new URLSearchParams({ status })
  if (location != null) params.set("location", String(location))
  return `/admin/inventory/orders?${params.toString()}`
}

function chipClass(active: boolean) {
  return cn(
    "rounded-full border px-3 py-1 text-sm font-medium transition-colors",
    active
      ? "border-primary bg-primary text-primary-foreground"
      : "border-border bg-background text-muted-foreground hover:text-foreground",
  )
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
      "id, order_number, status, location_id, created_at, ordering_completed_at, closed_at, inventory_counts(count_date), purchase_order_lines(ordered_qty, ordered_unit, units_per_case, received_qty, received_at)",
    )
    .order("created_at", { ascending: false })
    .limit(200)
  if (filter === "active") query = query.neq("status", "closed")
  if (filter === "closed") query = query.eq("status", "closed")
  if (locationFilter != null) query = query.eq("location_id", locationFilter)

  const { data, error } = await query
  const orders = (data ?? []) as OrderRow[]
  const locationName = new Map(locationList.map((l) => [l.id, l.name]))

  return (
    <AdminShell email={email}>
      <InventoryHeader
        title="Orders"
        description="Each submitted count creates an order sheet. Record what was ordered, then what arrived, then close it."
      />

      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-6">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter orders by status">
          <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Status</span>
          {FILTERS.map((f) => (
            <Link
              key={f.value}
              href={ordersHref(f.value, locationFilter)}
              aria-current={filter === f.value ? "page" : undefined}
              className={chipClass(filter === f.value)}
            >
              {f.label}
            </Link>
          ))}
        </div>
        {locationList.length > 1 ? (
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter orders by location">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Location</span>
            <Link
              href={ordersHref(filter, null)}
              aria-current={locationFilter == null ? "page" : undefined}
              className={chipClass(locationFilter == null)}
            >
              All locations
            </Link>
            {locationList.map((l) => (
              <Link
                key={l.id}
                href={ordersHref(filter, l.id)}
                aria-current={locationFilter === l.id ? "page" : undefined}
                className={chipClass(locationFilter === l.id)}
              >
                {l.name}
              </Link>
            ))}
          </div>
        ) : null}
      </div>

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
                  return (
                    <TableRow key={order.id}>
                      <TableCell className="whitespace-nowrap">
                        <Link href={`/admin/inventory/orders/${order.id}`} className="font-medium text-foreground underline-offset-4 hover:underline">
                          #{order.order_number}
                        </Link>
                        <span className="block text-xs text-muted-foreground">{formatDateTime(order.created_at)}</span>
                      </TableCell>
                      <TableCell>{locationName.get(order.location_id) ?? "—"}</TableCell>
                      <TableCell className="whitespace-nowrap">{formatCountDate(count?.count_date)}</TableCell>
                      <TableCell className="text-right tabular-nums">{order.purchase_order_lines.length}</TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums">
                        <span className="block">
                          {formatQty(totals.orderedCases)} / {formatQty(totals.receivedCases)}{" "}
                          <span className="text-xs text-muted-foreground">cs</span>
                        </span>
                        <span className="block">
                          {formatQty(totals.orderedEach)} / {formatQty(totals.receivedEach)}{" "}
                          <span className="text-xs text-muted-foreground">ea</span>
                        </span>
                      </TableCell>
                      <TableCell>
                        <OrderStatusBadge status={order.status} />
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
