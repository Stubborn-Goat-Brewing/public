import { notFound } from "next/navigation"
import type { AdminSession } from "@/lib/admin/guard"
import { FINANCE_VIEW, hasAny } from "@/lib/admin/permissions"
import { loadStaffNames } from "@/lib/admin/staff-names"
import {
  SupplierOrderView,
  type PoLine,
  type PoProduct,
  type PoReceipt,
} from "@/components/admin/inventory/supplier-order-view"
import { OrderInvoices } from "@/components/admin/inventory/order-invoices"
import { loadOrderInvoices } from "@/lib/inventory/order-invoices"
import { formatDateTime, type OrderStatus } from "@/lib/inventory/format"
import { normalizeVendor, VENDOR_SELECT } from "@/lib/inventory/vendors"
import type { OrderVendorInfo } from "@/components/admin/inventory/vendor-ordering-dialog"

const PRODUCT_SELECT = "id, brand, name, container_size, base_unit, is_perishable, item_units!item_units_product_id_fkey(id, name, factor, is_purchase_unit)"

type ProductRow = {
  id: string
  brand: string | null
  name: string
  container_size: string | null
  base_unit: string
  is_perishable: boolean | null
  item_units: { id: string; name: string; factor: number; is_purchase_unit: boolean }[] | null
}

function labelOf(p: { brand: string | null; name: string; container_size: string | null }) {
  const base = [p.brand, p.name].filter(Boolean).join(" ")
  return p.container_size ? `${base} (${p.container_size})` : base
}

function toProduct(p: ProductRow): PoProduct {
  return {
    id: p.id,
    label: labelOf(p),
    base_unit: p.base_unit,
    is_perishable: Boolean(p.is_perishable),
    units: (p.item_units ?? [])
      .map((u) => ({ id: u.id, name: u.name, factor: Number(u.factor), is_purchase_unit: u.is_purchase_unit }))
      .sort((a, b) => b.factor - a.factor),
  }
}

export async function SupplierOrder({
  id,
  supabase,
  permissions,
}: {
  id: string
  supabase: AdminSession["supabase"]
  permissions: AdminSession["permissions"]
}) {
  const { data: order } = await supabase
    .from("purchase_orders")
    .select(
      "id, order_number, status, location_id, vendor_id, notes, created_at, created_by_email, ordering_completed_at, ordering_completed_by_email, closed_at, closed_by_email, canceled_at, canceled_by_email, cancel_reason, updated_at, locations(name), vendors(name)",
    )
    .eq("id", id)
    .maybeSingle()
  if (!order) notFound()

  const [{ data: lineRows }, { data: statusRows }, { data: receiptRows }, { data: areaRows }, { data: stocked }, { data: allVendors }] =
    await Promise.all([
      supabase
        .from("purchase_order_lines")
        .select(
          "id, product_id, brand, product_name, container_size, ordered_qty_base, unit_factor, purchase_unit_name, est_unit_cost, closed_short_qty_base, closed_short_reason, is_added_manually",
        )
        .eq("purchase_order_id", id)
        .order("sort_order")
        .order("product_name"),
      supabase
        .from("po_line_status")
        .select("line_id, ordered_base, received_base, damaged_base, outstanding_base")
        .eq("purchase_order_id", id),
      supabase
        .from("po_receipts")
        .select(
          "id, received_at, received_by_email, notes, po_receipt_lines(id, purchase_order_line_id, product_id, qty_base, condition, unit_cost, is_substitute, area_id, notes)",
        )
        .eq("purchase_order_id", id)
        .order("received_at", { ascending: false }),
      supabase
        .from("storage_areas")
        .select("id, name")
        .eq("location_id", order.location_id)
        .eq("is_active", true)
        .order("sort_order"),
      order.status === "open" || order.status === "ordered"
        ? supabase
            .from("products")
            .select(`${PRODUCT_SELECT}, product_locations!inner(location_id, is_stocked)`)
            .eq("status", "carry")
            .eq("product_locations.location_id", order.location_id)
            .eq("product_locations.is_stocked", true)
            .order("brand")
            .order("name")
        : Promise.resolve({ data: [] as ProductRow[] }),
      supabase.from("vendors").select("id, name").order("name"),
    ])

  const products = new Map<string, PoProduct>()
  for (const p of (stocked ?? []) as ProductRow[]) products.set(p.id, toProduct(p))
  const lineProductIds = [
    ...new Set([
      ...(lineRows ?? []).map((l) => l.product_id as string),
      ...(receiptRows ?? []).flatMap((r) => (r.po_receipt_lines ?? []).map((l) => l.product_id as string)),
    ]),
  ].filter((pid) => !products.has(pid))
  if (lineProductIds.length > 0) {
    const { data: extra } = await supabase.from("products").select(PRODUCT_SELECT).in("id", lineProductIds)
    for (const p of (extra ?? []) as ProductRow[]) products.set(p.id, toProduct(p))
  }
  const addable = new Set(((stocked ?? []) as ProductRow[]).map((p) => p.id))

  const status = new Map((statusRows ?? []).map((s) => [s.line_id as string, s]))
  const lines: PoLine[] = (lineRows ?? []).map((l) => {
    const s = status.get(l.id)
    const product = products.get(l.product_id)
    const factor = Number(l.unit_factor ?? 1) || 1
    const unit = product?.units.find((u) => Math.abs(u.factor - factor) < 1e-9)
    return {
      id: l.id,
      product_id: l.product_id,
      label: labelOf({ brand: l.brand, name: l.product_name, container_size: l.container_size }),
      base_unit: product?.base_unit ?? "each",
      is_perishable: product?.is_perishable ?? false,
      factor,
      unit_id: unit?.id ?? null,
      unit_name: l.purchase_unit_name ?? product?.base_unit ?? "each",
      est_unit_cost: l.est_unit_cost == null ? null : Number(l.est_unit_cost),
      ordered_base: Number(s?.ordered_base ?? l.ordered_qty_base ?? 0),
      received_base: Number(s?.received_base ?? 0),
      damaged_base: Number(s?.damaged_base ?? 0),
      outstanding_base: Number(s?.outstanding_base ?? 0),
      closed_short_base: Number(l.closed_short_qty_base ?? 0),
      closed_short_reason: l.closed_short_reason,
    }
  })

  const areaName = new Map((areaRows ?? []).map((a) => [a.id as string, a.name as string]))
  const staffName = await loadStaffNames(supabase, [
    order.created_by_email,
    order.ordering_completed_by_email,
    order.closed_by_email,
    order.canceled_by_email,
    ...(receiptRows ?? []).map((r) => r.received_by_email),
  ])
  const nameOf = (email: string | null | undefined) => staffName(email) ?? email ?? "someone"
  const receipts: PoReceipt[] = (receiptRows ?? []).map((r) => ({
    id: r.id,
    received_at: r.received_at,
    received_by: nameOf(r.received_by_email),
    notes: r.notes,
    lines: (r.po_receipt_lines ?? []).map((l) => {
      const product = products.get(l.product_id)
      return {
        id: l.id,
        label: product?.label ?? "Item",
        base_unit: product?.base_unit ?? "each",
        units: product?.units ?? [],
        qty_base: Number(l.qty_base),
        condition: l.condition,
        unit_cost: l.unit_cost == null ? null : Number(l.unit_cost),
        is_substitute: l.is_substitute,
        area_name: l.area_id ? (areaName.get(l.area_id) ?? null) : null,
        notes: l.notes,
      }
    }),
  }))

  const vendor = (Array.isArray(order.vendors) ? order.vendors[0] : order.vendors) as { name: string } | null
  const location = (Array.isArray(order.locations) ? order.locations[0] : order.locations) as { name: string } | null
  const [{ invoices, attachable }, { data: vendorRow }] = await Promise.all([
    loadOrderInvoices(supabase, id, order.vendor_id ? [order.vendor_id] : []),
    order.vendor_id
      ? supabase.from("vendors").select(VENDOR_SELECT).eq("id", order.vendor_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ])
  const orderVendor = vendorRow ? normalizeVendor(vendorRow) : null
  const credentialBy = orderVendor?.credential?.updated_by
    ? (await loadStaffNames(supabase, [orderVendor.credential.updated_by]))(orderVendor.credential.updated_by)
    : null
  const vendorInfo: OrderVendorInfo | null = orderVendor
    ? {
        ...orderVendor,
        credentialLabel: orderVendor.credential
          ? `Updated ${formatDateTime(orderVendor.credential.updated_at)}${credentialBy ? ` by ${credentialBy}` : ""}.`
          : null,
      }
    : null

  return (
    <>
      <SupplierOrderView
        key={`${order.status}-${order.updated_at}-${lines.length}-${receipts.length}`}
        order={{
          id: order.id,
          order_number: order.order_number,
          status: order.status as OrderStatus,
          vendor_name: vendor?.name ?? "No supplier",
          location_name: location?.name ?? "—",
          created_at: order.created_at,
          created_by: nameOf(order.created_by_email),
          placed_at: order.ordering_completed_at,
          placed_by: nameOf(order.ordering_completed_by_email),
          closed_at: order.closed_at,
          closed_by: nameOf(order.closed_by_email),
          canceled_at: order.canceled_at,
          canceled_by: nameOf(order.canceled_by_email),
          cancel_reason: order.cancel_reason,
        }}
        lines={lines}
        products={[...products.values()].filter((p) => addable.has(p.id)).sort((a, b) => a.label.localeCompare(b.label))}
        areas={(areaRows ?? []) as { id: string; name: string }[]}
        receipts={receipts}
        vendorInfo={vendorInfo}
      />
      {order.status !== "open" && order.status !== "canceled" ? (
        <OrderInvoices
          orderId={order.id}
          invoices={invoices}
          attachable={attachable}
          canReview={hasAny(permissions, "invoices.approve")}
          canOpen={hasAny(permissions, FINANCE_VIEW)}
          orderVendors={order.vendor_id && vendor ? [{ id: order.vendor_id, name: vendor.name }] : []}
          vendors={(allVendors ?? []) as { id: string; name: string }[]}
        />
      ) : null}
    </>
  )
}
