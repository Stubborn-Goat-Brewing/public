import Link from "next/link"
import { requireAdmin } from "@/lib/admin/guard"
import { loadStaffNames } from "@/lib/admin/staff-names"
import { AdminShell } from "@/components/admin/admin-shell"
import { InventoryHeader } from "@/components/admin/inventory/inventory-subnav"
import { CountStatusBadge } from "@/components/admin/inventory/status-badge"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatCountDate, formatDateTime, type CountStatus } from "@/lib/inventory/format"
import { cn } from "@/lib/utils"

export const metadata = {
  title: "Inventory Counts | Admin",
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

interface CountRow {
  id: string
  location_id: number
  count_date: string
  status: CountStatus
  source: string
  created_by_email: string | null
  submitted_at: string | null
  submitted_by_email: string | null
  purchase_orders: { id: string; order_number: number }[] | { id: string; order_number: number } | null
}

export default async function CountsPage({
  searchParams,
}: {
  searchParams: Promise<{ location?: string }>
}) {
  const { email, supabase, permissions } = await requireAdmin(["inventory.count", "inventory.manage"])
  const { location } = await searchParams
  const locationId = location ? Number(location) : null

  const { data: locations } = await supabase.from("locations").select("id, name").order("sort_order")

  let query = supabase
    .from("inventory_counts")
    .select(
      "id, location_id, count_date, status, source, created_by_email, submitted_at, submitted_by_email, purchase_orders(id, order_number)",
    )
    .order("count_date", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(200)
  if (locationId && Number.isInteger(locationId)) query = query.eq("location_id", locationId)
  const { data, error } = await query

  const counts = (data ?? []) as CountRow[]
  const nameOf = await loadStaffNames(
    supabase,
    counts.flatMap((c) => [c.created_by_email, c.submitted_by_email]),
  )
  const locationName = new Map((locations ?? []).map((l) => [l.id as number, l.name as string]))

  return (
    <AdminShell email={email}>
      <InventoryHeader
        title="Inventory counts"
        description="Every point-in-time count, newest first."
        actions={
          permissions.includes("orders.manage") ? (
            <Button asChild variant="outline">
              <Link
                href={
                  locationId && Number.isInteger(locationId)
                    ? `/admin/inventory/orders/suggestions?location=${locationId}`
                    : "/admin/inventory/orders/suggestions"
                }
              >
                Build order from latest count
              </Link>
            </Button>
          ) : null
        }
      />

      <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Filter by location">
        <FilterLink href="/admin/inventory/counts" active={!locationId}>
          All locations
        </FilterLink>
        {(locations ?? []).map((l) => (
          <FilterLink key={l.id} href={`/admin/inventory/counts?location=${l.id}`} active={locationId === l.id}>
            {l.name}
          </FilterLink>
        ))}
      </div>

      {error ? (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
          Could not load counts: {error.message}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Count date</TableHead>
                <TableHead>Location</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Submitted</TableHead>
                <TableHead>Order</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {counts.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">
                    No counts yet.
                  </TableCell>
                </TableRow>
              ) : (
                counts.map((count) => {
                  const po = Array.isArray(count.purchase_orders) ? count.purchase_orders[0] : count.purchase_orders
                  return (
                    <TableRow key={count.id}>
                      <TableCell className="whitespace-nowrap">
                        <Link href={`/admin/inventory/counts/${count.id}`} className="font-medium text-foreground underline-offset-4 hover:underline">
                          {formatCountDate(count.count_date)}
                        </Link>
                        {count.source === "spreadsheet_import" ? (
                          <span className="ml-2 text-xs text-muted-foreground">Imported</span>
                        ) : null}
                      </TableCell>
                      <TableCell>{locationName.get(count.location_id) ?? "—"}</TableCell>
                      <TableCell>
                        <CountStatusBadge status={count.status} />
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                        {count.submitted_at ? (
                          <>
                            {formatDateTime(count.submitted_at)}
                            {count.submitted_by_email ? <span className="block text-xs">{nameOf(count.submitted_by_email)}</span> : null}
                          </>
                        ) : (
                          `Started by ${nameOf(count.created_by_email) ?? "—"}`
                        )}
                      </TableCell>
                      <TableCell>
                        {po ? (
                          <Link href={`/admin/inventory/orders/${po.id}`} className="text-sm font-medium text-foreground underline-offset-4 hover:underline">
                            #{po.order_number}
                          </Link>
                        ) : (
                          <span className="text-sm text-muted-foreground">—</span>
                        )}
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

function FilterLink({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "rounded-full border px-3 py-1 text-sm font-medium transition-colors",
        active
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border bg-background text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
    </Link>
  )
}
