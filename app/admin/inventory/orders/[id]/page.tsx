import { notFound } from "next/navigation"
import { requireAdmin } from "@/lib/admin/guard"
import { loadStaffNames } from "@/lib/admin/staff-names"
import { AdminShell } from "@/components/admin/admin-shell"
import { OrderSheet, type OrderLine, type OrderSheetOrder } from "@/components/admin/inventory/order-sheet"
import type { OrderVendorInfo } from "@/components/admin/inventory/vendor-ordering-dialog"
import { normalizeVendor, VENDOR_SELECT } from "@/lib/inventory/vendors"
import { formatDateTime } from "@/lib/inventory/format"
import { OrderInvoices, type OrderInvoiceRow } from "@/components/admin/inventory/order-invoices"
import { num, type InvoiceStatus } from "@/lib/inventory/invoices"
import { SupplierOrder } from "./supplier-order"

export const metadata = {
  title: "Order | Admin",
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

export default async function OrderDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const { email, supabase } = await requireAdmin("orders.manage")

  const { data: order } = await supabase
    .from("purchase_orders")
    .select(
      "id, order_number, status, order_version, location_id, inventory_count_id, notes, created_at, created_by_email, ordering_completed_at, ordering_completed_by_email, closed_at, closed_by_email, updated_at, locations(name), inventory_counts(count_date)",
    )
    .eq("id", id)
    .maybeSingle()
  if (!order) notFound()

  if (order.order_version === 2) {
    return (
      <AdminShell email={email}>
        <SupplierOrder id={id} supabase={supabase} />
      </AdminShell>
    )
  }

  const [{ data: lines }, { data: products }, { data: invoiceRows }, { data: allVendors }] = await Promise.all([
    supabase
      .from("purchase_order_lines")
      .select(
        "id, product_id, sku, brand, product_name, container_size, units_per_case, order_unit, vendor, vendor_id, category, par_level, on_hand, on_order, suggested_qty, suggested_cases, ordered_unit, ordered_qty, ordered_at, ordered_by_email, not_ordered_reason, received_qty, received_at, received_by_email, not_received_reason, not_received_note, notes, is_added_manually",
      )
      .eq("purchase_order_id", id)
      .order("vendor")
      .order("sort_order"),
    order.status === "open"
      ? supabase
          .from("bar_products")
          .select("id, sku, brand, name, container_size, vendor")
          .eq("status", "carry")
          .order("vendor")
          .order("brand")
      : Promise.resolve({ data: [] as { id: string; sku: string; brand: string; name: string; container_size: string; vendor: string }[] }),
    supabase
      .from("invoices")
      .select("id, status, invoice_number, invoice_date, total, file_name, vendors(name)")
      .eq("purchase_order_id", id)
      .order("created_at"),
    supabase.from("vendors").select("id, name").order("name"),
  ])

  const invoices: OrderInvoiceRow[] = (invoiceRows ?? []).map((i) => {
    const v = (Array.isArray(i.vendors) ? i.vendors[0] : i.vendors) as { name: string } | null
    return {
      id: i.id,
      status: i.status as InvoiceStatus,
      invoice_number: i.invoice_number,
      invoice_date: i.invoice_date,
      total: num(i.total),
      file_name: i.file_name,
      vendor_name: v?.name ?? "Vendor",
    }
  })
  const lineVendors = new Map<string, string>()
  for (const l of lines ?? []) {
    if (l.vendor_id && (order.status === "open" || (l.ordered_qty ?? 0) > 0)) lineVendors.set(l.vendor_id, l.vendor)
  }

  const location = Array.isArray(order.locations) ? order.locations[0] : order.locations
  const count = Array.isArray(order.inventory_counts) ? order.inventory_counts[0] : order.inventory_counts
  const onOrder = new Set((lines ?? []).map((l) => l.product_id as string))
  const vendorIds = [...new Set((lines ?? []).map((l) => l.vendor_id as string | null).filter(Boolean))] as string[]
  const { data: vendorRows } =
    order.status === "open" && vendorIds.length > 0
      ? await supabase.from("vendors").select(VENDOR_SELECT).in("id", vendorIds)
      : { data: [] }
  const orderVendors = (vendorRows ?? []).map(normalizeVendor)

  const nameOf = await loadStaffNames(supabase, [
    order.created_by_email,
    order.ordering_completed_by_email,
    order.closed_by_email,
    ...orderVendors.map((v) => v.credential?.updated_by),
  ])
  const vendorInfo: Record<string, OrderVendorInfo> = Object.fromEntries(
    orderVendors.map((v) => [
      v.id,
      {
        ...v,
        credentialLabel: v.credential
          ? `Updated ${formatDateTime(v.credential.updated_at)}${
              v.credential.updated_by ? ` by ${nameOf(v.credential.updated_by)}` : ""
            }.`
          : null,
      },
    ]),
  )

  const sheetOrder: OrderSheetOrder = {
    id: order.id,
    order_number: order.order_number,
    status: order.status,
    notes: order.notes,
    location_name: (location as { name: string } | null)?.name ?? "—",
    inventory_count_id: order.inventory_count_id,
    count_date: (count as { count_date: string } | null)?.count_date ?? null,
    created_at: order.created_at,
    created_by_email: nameOf(order.created_by_email),
    ordering_completed_at: order.ordering_completed_at,
    ordering_completed_by_email: nameOf(order.ordering_completed_by_email),
    closed_at: order.closed_at,
    closed_by_email: nameOf(order.closed_by_email),
  }

  return (
    <AdminShell email={email}>
      <OrderSheet
        key={`${order.status}-${order.updated_at}-${lines?.length ?? 0}`}
        order={sheetOrder}
        lines={(lines ?? []) as OrderLine[]}
        vendorInfo={vendorInfo}
        addableProducts={(products ?? [])
          .filter((p) => !onOrder.has(p.id))
          .map((p) => ({ id: p.id, label: `${p.brand} ${p.name} (${p.container_size})`, vendor: p.vendor }))}
      />
      {order.status !== "open" || invoices.length > 0 ? (
        <OrderInvoices
          orderId={order.id}
          invoices={invoices}
          orderVendors={[...lineVendors].map(([vid, name]) => ({ id: vid, name })).sort((a, b) => a.name.localeCompare(b.name))}
          vendors={(allVendors ?? []) as { id: string; name: string }[]}
        />
      ) : null}
    </AdminShell>
  )
}
