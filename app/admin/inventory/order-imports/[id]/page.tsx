import Link from "next/link"
import { notFound, redirect } from "next/navigation"
import { requireAdmin } from "@/lib/admin/guard"
import { hasAny } from "@/lib/admin/permissions"
import { AdminShell } from "@/components/admin/admin-shell"
import { InventoryHeader } from "@/components/admin/inventory/inventory-subnav"
import { Button } from "@/components/ui/button"
import {
  OrderImportReview,
  type ImportLine,
  type ImportProductOption,
} from "@/components/admin/inventory/order-import-review"
import type { QuickAddCatalog } from "@/components/admin/inventory/quick-add-product-dialog"
import { CONTAINER_SIZES, formatDateTime } from "@/lib/inventory/format"
import type { OrderImportStatus, ProductUnit } from "@/lib/inventory/order-import"

export const metadata = {
  title: "Review uploaded order | Admin",
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v))

export default async function OrderImportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const { email, supabase, permissions } = await requireAdmin("orders.manage")

  const { data: imp } = await supabase
    .from("order_imports")
    .select(
      "id, status, vendor_id, location_id, file_path, file_name, vendor_order_number, order_date, notes, extraction_error, purchase_order_id, uploaded_by_email, created_at, vendors(name), locations(name)",
    )
    .eq("id", id)
    .maybeSingle()
  if (!imp) notFound()
  if (imp.status === "imported" && imp.purchase_order_id) redirect(`/admin/inventory/orders/${imp.purchase_order_id}`)

  const [{ data: lines }, { data: vendorItems }, { data: products }, signed, { data: categories }, { data: subcategories }] =
    await Promise.all([
      supabase
        .from("order_import_lines")
        .select("id, line_no, vendor_item_code, description, quantity, unit_label, unit_id, unit_price, extended_price, product_id, match_source, is_skipped")
        .eq("import_id", id)
        .order("line_no"),
      supabase.from("vendor_products").select("product_id").eq("vendor_id", imp.vendor_id),
      supabase
        .from("products")
        .select(
          "id, brand, name, container_size, units_per_case, order_unit, base_unit, vendor_id, status, item_units!item_units_product_id_fkey(id, name, factor, is_purchase_unit)",
        )
        .order("brand")
        .order("name")
        .limit(5000),
      supabase.storage.from("invoices").createSignedUrl(imp.file_path, 60 * 60),
      supabase.from("inventory_categories").select("id, name").eq("is_active", true).order("name"),
      supabase.from("inventory_subcategories").select("id, category_id, name").eq("is_active", true).order("name"),
    ])

  const vendorProductIds = new Set((vendorItems ?? []).map((v) => v.product_id as string))
  const productOptions: ImportProductOption[] = (products ?? []).map((p) => ({
    id: p.id,
    label: `${p.brand} ${p.name} (${p.container_size})`,
    units_per_case: Number(p.units_per_case) || 1,
    base_unit: p.base_unit,
    units: ((p.item_units ?? []) as ProductUnit[]).map((u) => ({ ...u, factor: Number(u.factor) })),
    fromVendor: p.vendor_id === imp.vendor_id || vendorProductIds.has(p.id),
    discontinued: p.status !== "carry",
  }))

  const sizeByKey = new Map<string, string>()
  for (const s of [...CONTAINER_SIZES, ...(products ?? []).map((p) => p.container_size as string)]) {
    const key = s?.trim().toLowerCase()
    if (key && !sizeByKey.has(key)) sizeByKey.set(key, s.trim())
  }
  const catalog: QuickAddCatalog = {
    categories: categories ?? [],
    subcategories: subcategories ?? [],
    containerSizes: [...sizeByKey.values()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
  }

  const importLines: ImportLine[] = (lines ?? []).map((l) => ({
    id: l.id,
    line_no: l.line_no,
    vendor_item_code: l.vendor_item_code,
    description: l.description,
    quantity: num(l.quantity),
    unit_label: l.unit_label,
    unit_id: l.unit_id,
    unit_price: num(l.unit_price),
    extended_price: num(l.extended_price),
    product_id: l.product_id,
    match_source: l.match_source,
    is_skipped: l.is_skipped,
  }))

  const vendor = Array.isArray(imp.vendors) ? imp.vendors[0] : imp.vendors
  const location = Array.isArray(imp.locations) ? imp.locations[0] : imp.locations
  const vendorName = (vendor as { name: string } | null)?.name ?? "Unknown vendor"

  return (
    <AdminShell email={email}>
      <InventoryHeader
        title={`Uploaded order: ${vendorName}`}
        description={`For ${(location as { name: string } | null)?.name ?? "—"}. Uploaded ${formatDateTime(imp.created_at)}${
          imp.uploaded_by_email ? ` by ${imp.uploaded_by_email}` : ""
        }.`}
        actions={
          <Button asChild variant="outline">
            <Link href="/admin/inventory/orders">Back to orders</Link>
          </Button>
        }
      />
      <OrderImportReview
        importId={imp.id}
        status={imp.status as OrderImportStatus}
        vendorName={vendorName}
        fileName={imp.file_name}
        pdfUrl={signed.data?.signedUrl ?? null}
        extractionError={imp.extraction_error}
        header={{ vendorOrderNumber: imp.vendor_order_number, orderDate: imp.order_date, notes: imp.notes }}
        lines={importLines}
        products={productOptions}
        catalog={catalog}
        canAddProducts={hasAny(permissions, ["inventory.manage"])}
      />
    </AdminShell>
  )
}
