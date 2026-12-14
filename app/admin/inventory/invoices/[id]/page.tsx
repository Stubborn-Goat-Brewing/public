import Link from "next/link"
import { notFound } from "next/navigation"
import { requireAdmin } from "@/lib/admin/guard"
import { loadStaffNames } from "@/lib/admin/staff-names"
import { AdminShell } from "@/components/admin/admin-shell"
import { InventoryHeader } from "@/components/admin/inventory/inventory-subnav"
import { InvoiceStatusBadge } from "@/components/admin/inventory/status-badge"
import { InvoiceReview, type ProductOption, type ReviewInvoice } from "@/components/admin/inventory/invoice-review"
import { formatDateTime } from "@/lib/inventory/format"
import { num, type InvoiceLine, type InvoiceStatus } from "@/lib/inventory/invoices"

export const metadata = {
  title: "Invoice | Admin",
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const { email, supabase } = await requireAdmin("orders.manage")

  const { data: invoice } = await supabase
    .from("invoices")
    .select(
      "id, status, vendor_id, purchase_order_id, invoice_number, invoice_date, subtotal, tax, deposits, discounts, allocate_discounts, total, file_path, file_name, notes, extraction_error, extraction_model, extracted_at, uploaded_by_email, created_at, approved_at, approved_by_email, updated_at, vendors(name), purchase_orders(order_number)",
    )
    .eq("id", id)
    .maybeSingle()
  if (!invoice) notFound()

  const [{ data: lines }, { data: vendorItems }, { data: products }, { data: history }, { data: orderLines }, signed] =
    await Promise.all([
      supabase
        .from("invoice_lines")
        .select(
          "id, line_no, line_type, vendor_item_code, description, quantity, unit, list_unit_price, unit_discount, unit_price, extended_price, product_id, purchase_order_line_id, match_source",
        )
        .eq("invoice_id", id)
        .order("line_no"),
      supabase.from("vendor_products").select("product_id, vendor_item_code").eq("vendor_id", invoice.vendor_id),
      supabase
        .from("bar_products")
        .select("id, brand, name, container_size, units_per_case, order_unit, vendor_id, status")
        .order("brand")
        .order("name"),
      supabase
        .from("product_price_history")
        .select("product_id, unit, list_unit_price, unit_price, cost_per_each, invoice_date, invoice_id")
        .eq("vendor_id", invoice.vendor_id)
        .neq("invoice_id", id)
        .order("invoice_date", { ascending: false })
        .limit(2000),
      invoice.purchase_order_id
        ? supabase
            .from("purchase_order_lines")
            .select("id, product_id, received_qty, ordered_qty")
            .eq("purchase_order_id", invoice.purchase_order_id)
        : Promise.resolve({ data: [] as { id: string; product_id: string; received_qty: number | null; ordered_qty: number | null }[] }),
      supabase.storage.from("invoices").createSignedUrl(invoice.file_path, 60 * 60),
    ])

  const codeByProduct = new Map((vendorItems ?? []).map((v) => [v.product_id as string, v.vendor_item_code as string | null]))
  const lastPrice: Record<
    string,
    { unit: "case" | "each"; list_unit_price: number | null; unit_price: number; cost_per_each: number; invoice_date: string }
  > = {}
  for (const h of history ?? []) {
    if (lastPrice[h.product_id]) continue
    lastPrice[h.product_id] = {
      unit: h.unit,
      list_unit_price: num(h.list_unit_price),
      unit_price: num(h.unit_price) ?? 0,
      cost_per_each: num(h.cost_per_each) ?? 0,
      invoice_date: h.invoice_date,
    }
  }
  const productOptions: ProductOption[] = (products ?? []).map((p) => ({
    id: p.id,
    label: `${p.brand} ${p.name} (${p.container_size})`,
    units_per_case: p.units_per_case,
    order_unit: p.order_unit as ProductOption["order_unit"],
    fromVendor: p.vendor_id === invoice.vendor_id || codeByProduct.has(p.id),
    discontinued: p.status !== "carry",
    vendor_item_code: codeByProduct.get(p.id) ?? null,
  }))
  const received: Record<string, { received_qty: number | null; ordered_qty: number | null }> = Object.fromEntries(
    (orderLines ?? []).map((l) => [l.product_id, { received_qty: l.received_qty, ordered_qty: l.ordered_qty }]),
  )

  const vendor = (Array.isArray(invoice.vendors) ? invoice.vendors[0] : invoice.vendors) as { name: string } | null
  const order = (Array.isArray(invoice.purchase_orders) ? invoice.purchase_orders[0] : invoice.purchase_orders) as {
    order_number: number
  } | null
  const nameOf = await loadStaffNames(supabase, [invoice.uploaded_by_email, invoice.approved_by_email])

  const reviewInvoice: ReviewInvoice = {
    id: invoice.id,
    status: invoice.status as InvoiceStatus,
    invoice_number: invoice.invoice_number,
    invoice_date: invoice.invoice_date,
    subtotal: num(invoice.subtotal),
    tax: num(invoice.tax),
    deposits: num(invoice.deposits),
    discounts: num(invoice.discounts),
    allocate_discounts: invoice.allocate_discounts ?? true,
    total: num(invoice.total),
    notes: invoice.notes,
    extraction_error: invoice.extraction_error,
    purchase_order_id: invoice.purchase_order_id,
  }
  const reviewLines: InvoiceLine[] = (lines ?? []).map((l) => ({
    ...l,
    quantity: num(l.quantity),
    list_unit_price: num(l.list_unit_price),
    unit_discount: num(l.unit_discount),
    unit_price: num(l.unit_price),
    extended_price: num(l.extended_price),
  })) as InvoiceLine[]

  const meta = [
    `Uploaded ${formatDateTime(invoice.created_at)} by ${nameOf(invoice.uploaded_by_email)}`,
    invoice.approved_at ? `Approved ${formatDateTime(invoice.approved_at)} by ${nameOf(invoice.approved_by_email) ?? "staff"}` : null,
  ].filter(Boolean)

  return (
    <AdminShell email={email}>
      <InventoryHeader
        title={`${vendor?.name ?? "Vendor"} invoice${invoice.invoice_number ? ` #${invoice.invoice_number}` : ""}`}
        description={
          <>
            {order && invoice.purchase_order_id ? (
              <>
                For{" "}
                <Link
                  href={`/admin/inventory/orders/${invoice.purchase_order_id}`}
                  className="text-foreground underline-offset-4 hover:underline"
                >
                  order #{order.order_number}
                </Link>
                {" · "}
              </>
            ) : (
              "Not linked to an order · "
            )}
            {meta.join(" · ")}
          </>
        }
        actions={<InvoiceStatusBadge status={reviewInvoice.status} />}
      />
      <InvoiceReview
        key={invoice.updated_at}
        invoice={reviewInvoice}
        lines={reviewLines}
        products={productOptions}
        lastPrice={lastPrice}
        received={received}
        pdfUrl={signed.data?.signedUrl ?? null}
        fileName={invoice.file_name}
      />
    </AdminShell>
  )
}
