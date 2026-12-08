import Link from "next/link"
import { requireAdmin } from "@/lib/admin/guard"
import { AdminShell } from "@/components/admin/admin-shell"
import { InventoryHeader, InventorySubnav } from "@/components/admin/inventory/inventory-subnav"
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
    received_qty: number | null
    received_at: string | null
  }[]
}

export default async function OrdersPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const { email, supabase } = await requireAdmin()
  const { status } = await searchParams
  const filter = FILTERS.find((f) => f.value === status)?.value ?? "active"

  let query = supabase
    .from("purchase_orders")
    .select(
      "id, order_number, status, location_id, created_at, ordering_completed_at, closed_at, inventory_counts(count_date), purchase_order_lines(ordered_qty, received_qty, received_at)",
    )
    .order("created_at", { ascending: false })
    .limit(200)
  if (filter === "active") query = query.neq("status", "closed")
  if (filter === "closed") query = query.eq("status", "closed")

  const [{ data, error }, { data: locations }] = await Promise.all([
    query,
    supabase.from("locations").select("id, name"),
  ])
  const orders = (data ?? []) as OrderRow[]
  const locationName = new Map((locations ?? []).map((l) => [l.id as number, l.name as string]))

  return (
    <AdminShell email={email}>
      <InventoryHeader
        title="Orders"
        description="Each submitted count creates an order sheet. Record what was ordered, then what arrived, then close it."
      />
      <InventorySubnav />

      <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Filter orders">
        {FILTERS.map((f) => (
          <Link
            key={f.value}
            href={`/admin/inventory/orders?status=${f.value}`}
            aria-current={filter === f.value ? "page" : undefined}
            className={cn(
              "rounded-full border px-3 py-1 text-sm font-medium transition-colors",
              filter === f.value
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-background text-muted-foreground hover:text-foreground",
            )}
          >
            {f.label}
          </Link>
        ))}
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
                  const orderedEach = order.purchase_order_lines.reduce((s, l) => s + (l.ordered_qty ?? 0), 0)
                  const receivedEach = order.purchase_order_lines.reduce((s, l) => s + (l.received_qty ?? 0), 0)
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
                      <TableCell className="text-right tabular-nums">
                        {orderedEach} / {receivedEach}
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
