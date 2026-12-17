import Link from "next/link"
import { requireAdmin } from "@/lib/admin/guard"
import { AdminShell } from "@/components/admin/admin-shell"
import { InventoryHeader } from "@/components/admin/inventory/inventory-subnav"
import { OrderSuggestions, type SuggestionRow } from "@/components/admin/inventory/order-suggestions"
import { Button } from "@/components/ui/button"

export const metadata = {
  title: "Order suggestions | Admin",
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

const NUMERIC_FIELDS = [
  "pack_factor",
  "min_order_qty",
  "unit_cost",
  "target_base",
  "usable_base",
  "outstanding_base",
  "draft_base",
  "need_base",
  "suggested_units",
  "suggested_base",
  "est_cost",
] as const

export default async function OrderSuggestionsPage({ searchParams }: { searchParams: Promise<{ location?: string }> }) {
  const { email, supabase } = await requireAdmin("orders.manage")
  const { location } = await searchParams

  const { data: locations } = await supabase.from("locations").select("id, name").order("sort_order")
  const locationList = (locations ?? []) as { id: number; name: string }[]
  const requested = Number(location)
  const locationId = locationList.some((l) => l.id === requested) ? requested : (locationList[0]?.id ?? null)

  const [{ data, error }, { data: vendors }] = await Promise.all([
    locationId == null
      ? Promise.resolve({ data: [], error: null })
      : supabase.rpc("order_suggestions", { p_location: locationId }),
    supabase.from("vendors").select("id, name").eq("is_active", true).order("name"),
  ])

  const rows: SuggestionRow[] = ((data ?? []) as Record<string, unknown>[])
    .map((r) => {
      const row = { ...r } as Record<string, unknown>
      for (const f of NUMERIC_FIELDS) row[f] = r[f] == null ? null : Number(r[f])
      return row as unknown as SuggestionRow
    })
    .sort((a, b) => a.product_label.localeCompare(b.product_label))

  return (
    <AdminShell email={email}>
      <InventoryHeader
        title="Order suggestions"
        description="What to order to get back to target, after usable stock and anything already on the way. Adjust quantities, then create one draft order per supplier."
        actions={
          <Button asChild variant="outline">
            <Link href="/admin/inventory/orders">All orders</Link>
          </Button>
        }
      />
      {error ? (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
          Could not load suggestions: {error.message}
        </p>
      ) : locationId == null ? (
        <p className="text-sm text-muted-foreground">Add a location first.</p>
      ) : (
        <OrderSuggestions
          key={locationId}
          rows={rows}
          locations={locationList}
          locationId={locationId}
          vendors={(vendors ?? []) as { id: string; name: string }[]}
        />
      )}
    </AdminShell>
  )
}
