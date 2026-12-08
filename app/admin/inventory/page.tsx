import Link from "next/link"
import { ArrowRight } from "lucide-react"
import { requireAdmin } from "@/lib/admin/guard"
import { AdminShell } from "@/components/admin/admin-shell"
import { InventoryHeader } from "@/components/admin/inventory/inventory-subnav"
import { StartInventoryButton } from "@/components/admin/inventory/start-count-button"
import { OrderStatusBadge } from "@/components/admin/inventory/status-badge"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatCountDate, formatDateTime, type OrderStatus } from "@/lib/inventory/format"

export const metadata = {
  title: "Inventory and Ordering | Admin",
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

interface LocationRow {
  id: number
  name: string
  opens_on: string | null
}

interface CountSummary {
  id: string
  location_id: number
  count_date: string
  status: "draft" | "submitted"
  submitted_at: string | null
  submitted_by_email: string | null
  inventory_count_lines: { on_hand: number | null }[]
}

interface OpenOrder {
  id: string
  order_number: number
  status: OrderStatus
  location_id: number
  created_at: string
  purchase_order_lines: { ordered_qty: number | null; received_at: string | null }[]
}

export default async function InventoryOverviewPage() {
  const { email, supabase } = await requireAdmin()

  const [locationsRes, draftsRes, recentRes, ordersRes] = await Promise.all([
    supabase.from("locations").select("id, name, opens_on").eq("is_active", true).order("sort_order"),
    supabase
      .from("inventory_counts")
      .select("id, location_id, count_date, status, submitted_at, submitted_by_email, inventory_count_lines(on_hand)")
      .eq("status", "draft"),
    supabase
      .from("inventory_counts")
      .select("id, location_id, count_date, status, submitted_at, submitted_by_email")
      .eq("status", "submitted")
      .order("count_date", { ascending: false })
      .order("submitted_at", { ascending: false })
      .limit(50),
    supabase
      .from("purchase_orders")
      .select("id, order_number, status, location_id, created_at, purchase_order_lines(ordered_qty, received_at)")
      .neq("status", "closed")
      .order("created_at", { ascending: false }),
  ])

  const locations = (locationsRes.data ?? []) as LocationRow[]
  const drafts = (draftsRes.data ?? []) as CountSummary[]
  const recent = (recentRes.data ?? []) as Omit<CountSummary, "inventory_count_lines">[]
  const orders = (ordersRes.data ?? []) as OpenOrder[]
  const locationName = new Map(locations.map((l) => [l.id, l.name]))
  const loadError = locationsRes.error ?? draftsRes.error ?? recentRes.error ?? ordersRes.error

  return (
    <AdminShell email={email}>
      <InventoryHeader
        title="Inventory and Ordering"
        description="Weekly counts for each location. Submitting a count creates an order sheet for anything below par."
        actions={
          <StartInventoryButton
            locations={locations.map((l) => ({
              id: l.id,
              name: l.name,
              draftId: drafts.find((d) => d.location_id === l.id)?.id ?? null,
            }))}
          />
        }
      />

      {loadError ? (
        <p role="alert" className="mb-6 rounded-md border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
          Could not load inventory: {loadError.message}
        </p>
      ) : null}

      <section aria-labelledby="locations-heading" className="mb-10">
        <h2 id="locations-heading" className="sr-only">
          Locations
        </h2>
        <ul className="grid gap-4 md:grid-cols-2">
          {locations.map((location) => {
            const draft = drafts.find((d) => d.location_id === location.id)
            const last = recent.find((c) => c.location_id === location.id)
            const counted = draft?.inventory_count_lines.filter((l) => l.on_hand !== null).length ?? 0
            const total = draft?.inventory_count_lines.length ?? 0
            const notOpenYet = location.opens_on && location.opens_on > new Date().toISOString().slice(0, 10)

            return (
              <li key={location.id} className="flex flex-col gap-4 rounded-lg border border-border bg-card p-5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-lg font-semibold text-card-foreground">{location.name}</h3>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {last ? (
                        <>
                          Last count{" "}
                          <Link href={`/admin/inventory/counts/${last.id}`} className="font-medium text-foreground underline-offset-4 hover:underline">
                            {formatCountDate(last.count_date)}
                          </Link>
                          {last.submitted_by_email ? ` by ${last.submitted_by_email}` : null}
                        </>
                      ) : (
                        "No counts submitted yet"
                      )}
                    </p>
                  </div>
                  {notOpenYet ? (
                    <span className="whitespace-nowrap rounded-full border border-border bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                      Opens {formatCountDate(location.opens_on)}
                    </span>
                  ) : null}
                </div>

                {draft ? (
                  <div className="flex flex-col gap-3">
                    <div>
                      <div className="mb-1.5 flex justify-between text-sm">
                        <span className="font-medium text-foreground">
                          Count in progress · {formatCountDate(draft.count_date)}
                        </span>
                        <span className="tabular-nums text-muted-foreground">
                          {counted}/{total}
                        </span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                        <div className="h-full bg-primary" style={{ width: `${total ? (counted / total) * 100 : 0}%` }} />
                      </div>
                    </div>
                    <Button asChild>
                      <Link href={`/admin/inventory/counts/${draft.id}`}>
                        Continue count
                        <ArrowRight className="ml-1.5 h-4 w-4" aria-hidden="true" />
                      </Link>
                    </Button>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">No count in progress.</p>
                )}
              </li>
            )
          })}
        </ul>
      </section>

      <section aria-labelledby="orders-heading">
        <div className="mb-3 flex items-center justify-between">
          <h2 id="orders-heading" className="text-lg font-semibold text-foreground">
            Orders in progress
          </h2>
          <Button asChild variant="ghost" size="sm">
            <Link href="/admin/inventory/orders">All orders</Link>
          </Button>
        </div>
        {orders.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
            No open orders. Submitting a count creates one.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Order</TableHead>
                  <TableHead>Location</TableHead>
                  <TableHead>Created</TableHead>
                  <TableHead>Progress</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {orders.map((order) => {
                  const lines = order.purchase_order_lines
                  const ordered = lines.filter((l) => l.ordered_qty !== null).length
                  const toReceive = lines.filter((l) => (l.ordered_qty ?? 0) > 0)
                  const received = toReceive.filter((l) => l.received_at).length
                  return (
                    <TableRow key={order.id}>
                      <TableCell>
                        <Link href={`/admin/inventory/orders/${order.id}`} className="font-medium text-foreground underline-offset-4 hover:underline">
                          #{order.order_number}
                        </Link>
                      </TableCell>
                      <TableCell>{locationName.get(order.location_id) ?? "—"}</TableCell>
                      <TableCell className="whitespace-nowrap">{formatDateTime(order.created_at)}</TableCell>
                      <TableCell className="whitespace-nowrap tabular-nums text-muted-foreground">
                        {order.status === "open"
                          ? `${ordered}/${lines.length} recorded`
                          : `${received}/${toReceive.length} received`}
                      </TableCell>
                      <TableCell>
                        <OrderStatusBadge status={order.status} />
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </section>
    </AdminShell>
  )
}
