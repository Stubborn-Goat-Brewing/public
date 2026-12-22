import Link from "next/link"
import { notFound } from "next/navigation"
import { Button } from "@/components/ui/button"
import { requireAdmin } from "@/lib/admin/guard"
import { loadStaffNames } from "@/lib/admin/staff-names"
import { AdminShell } from "@/components/admin/admin-shell"
import { CountSheet, type CountLine, type CountSheetCount } from "@/components/admin/inventory/count-sheet"
import { DeleteRecordButton } from "@/components/admin/inventory/delete-record-button"
import { ReopenCountButton } from "@/components/admin/inventory/reopen-count-button"
import { CountV2Page } from "./count-v2-page"

export const metadata = {
  title: "Inventory Count | Admin",
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

export default async function CountDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const { email, supabase, permissions } = await requireAdmin(["inventory.count", "inventory.manage"])

  const { data: count } = await supabase
    .from("inventory_counts")
    .select(
      "id, location_id, count_date, status, notes, source, created_by_email, submitted_at, submitted_by_email, updated_at, count_version, scope, cutoff_at, locations(name), purchase_orders(id, order_number)",
    )
    .eq("id", id)
    .maybeSingle()
  if (!count) notFound()

  const linkedOrder = Array.isArray(count.purchase_orders) ? count.purchase_orders[0] : count.purchase_orders
  const deleteControl = !permissions.includes("inventory.manage") ? null : linkedOrder ? (
    <p className="text-right text-sm text-muted-foreground">
      {`Linked to order ${(linkedOrder as { order_number: string | number | null }).order_number ?? ""}`.trim()}
      {" — counts with an order can't be deleted."}
    </p>
  ) : (
    <DeleteRecordButton
      kind="count"
      id={count.id}
      description={
        count.status === "draft"
          ? "This draft and everything entered on it will be removed. This cannot be undone."
          : "This count and the stock adjustments it made will be removed, so stock levels return to what they were before it was finalized. A scheduled count it completed will reopen. This cannot be undone."
      }
    />
  )
  const deleteBar = deleteControl ? <div className="mb-4 flex justify-end">{deleteControl}</div> : null

  if (count.count_version === 2) {
    const location = Array.isArray(count.locations) ? count.locations[0] : count.locations
    const buildOrderLink =
      count.status === "submitted" && permissions.includes("orders.manage") ? (
        <Button asChild>
          <Link href={`/admin/inventory/orders/suggestions?location=${count.location_id}`}>
            Build order from this count
          </Link>
        </Button>
        ) : null
    const reopenControl =
      count.status === "submitted" && !linkedOrder && permissions.includes("inventory.manage") ? (
        <ReopenCountButton countId={count.id} />
      ) : null
    return (
      <AdminShell email={email}>
        {buildOrderLink || reopenControl || deleteControl ? (
          <div className="mb-4 flex flex-wrap items-center justify-end gap-3">
            {buildOrderLink}
            {reopenControl}
            {deleteControl}
          </div>
        ) : null}
        <CountV2Page
          supabase={supabase}
          countId={id}
          count={{
            id: count.id,
            status: count.status,
            location_name: (location as { name: string } | null)?.name ?? "—",
            scope: count.scope === "partial" ? "partial" : "full",
            cutoff_at: count.cutoff_at,
            notes: count.notes,
            created_by_email: count.created_by_email,
            submitted_at: count.submitted_at,
            submitted_by_email: count.submitted_by_email,
          }}
          updatedAt={count.updated_at}
          viewerEmail={email}
          canAdjust={permissions.includes("inventory.adjust")}
        />
      </AdminShell>
    )
  }

  const [{ data: lines }, { data: previous }] = await Promise.all([
    supabase
      .from("inventory_count_lines")
      .select(
        "id, product_id, sku, brand, product_name, container_size, units_per_case, vendor, category, product_status, par_level, on_hand, on_order",
      )
      .eq("count_id", id)
      .order("sort_order"),
    supabase
      .from("inventory_counts")
      .select("id, count_date")
      .eq("location_id", count.location_id)
      .eq("status", "submitted")
      .neq("id", id)
      .lte("count_date", count.count_date)
      .order("count_date", { ascending: false })
      .order("submitted_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ])

  // Last count's on-hand per product, shown next to each input as a sanity check.
  const lastByProduct = new Map<string, number | null>()
  if (previous) {
    const { data: prevLines } = await supabase
      .from("inventory_count_lines")
      .select("product_id, on_hand")
      .eq("count_id", previous.id)
    for (const l of prevLines ?? []) lastByProduct.set(l.product_id as string, l.on_hand as number | null)
  }

  const location = Array.isArray(count.locations) ? count.locations[0] : count.locations
  const po = Array.isArray(count.purchase_orders) ? count.purchase_orders[0] : count.purchase_orders
  const nameOf = await loadStaffNames(supabase, [count.created_by_email, count.submitted_by_email])

  const sheetCount: CountSheetCount = {
    id: count.id,
    status: count.status,
    count_date: count.count_date,
    notes: count.notes,
    source: count.source,
    location_name: (location as { name: string } | null)?.name ?? "—",
    created_by_email: nameOf(count.created_by_email),
    submitted_at: count.submitted_at,
    submitted_by_email: nameOf(count.submitted_by_email),
    previous_count_date: previous?.count_date ?? null,
    order: po ? { id: po.id as string, order_number: po.order_number as number } : null,
  }

  const sheetLines: CountLine[] = (lines ?? []).map((l) => ({
    ...(l as Omit<CountLine, "last_on_hand">),
    last_on_hand: lastByProduct.get(l.product_id as string) ?? null,
  }))

  return (
    <AdminShell email={email}>
      {deleteBar}
      <CountSheet key={`${count.status}-${count.updated_at}`} count={sheetCount} lines={sheetLines} />
    </AdminShell>
  )
}
