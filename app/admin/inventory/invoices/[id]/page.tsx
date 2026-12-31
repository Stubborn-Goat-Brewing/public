import Link from "next/link"
import { notFound } from "next/navigation"
import { requireAdmin } from "@/lib/admin/guard"
import { loadStaffNames } from "@/lib/admin/staff-names"
import { AdminShell } from "@/components/admin/admin-shell"
import { InventoryHeader } from "@/components/admin/inventory/inventory-subnav"
import { InvoiceStatusBadge } from "@/components/admin/inventory/status-badge"
import { InvoiceReview, type ProductOption, type ReviewInvoice } from "@/components/admin/inventory/invoice-review"
import {
  InvoiceControls,
  type InvoiceFlag,
  type InvoicePayment,
  type OrderRef,
  type PaymentHistoryEntry,
} from "@/components/admin/inventory/invoice-controls"
import { FINANCE_VIEW, hasAny } from "@/lib/admin/permissions"
import { CONTAINER_SIZES, formatCountDate, formatDateTime } from "@/lib/inventory/format"
import type { QuickAddCatalog } from "@/components/admin/inventory/quick-add-product-dialog"
import {
  PAYMENT_METHOD_LABEL,
  formatMoney,
  num,
  type InvoiceLine,
  type InvoiceStatus,
  type PaymentMethod,
  type PaymentStatus,
  basePerEach,
  poundInBase,
} from "@/lib/inventory/invoices"

type PaymentValues = {
  amount?: number | string | null
  paid_on?: string | null
  method?: string | null
  reference?: string | null
  notes?: string | null
  receipt_name?: string | null
}

type PaymentAuditRow = {
  occurred_at: string
  action: string
  actor: string
  record_id: string
  old_values: PaymentValues | null
  new_values: PaymentValues | null
}

function methodLabel(method: string | null | undefined) {
  return (method && PAYMENT_METHOD_LABEL[method as PaymentMethod]) || method || "unknown method"
}

function paymentLabel(v: PaymentValues | null) {
  if (!v) return "payment"
  const parts = [formatMoney(Number(v.amount ?? 0)), methodLabel(v.method).toLowerCase(), "payment"]
  return `${parts.join(" ")}${v.paid_on ? ` dated ${formatCountDate(v.paid_on)}` : ""}`
}

function describePaymentChange(row: PaymentAuditRow): PaymentHistoryEntry {
  const base = { at: formatDateTime(row.occurred_at), actor: row.actor, key: `${row.record_id}-${row.occurred_at}-${row.action}` }
  if (row.action === "insert") return { ...base, action: "Recorded", summary: paymentLabel(row.new_values) }
  if (row.action === "delete") return { ...base, action: "Deleted", summary: paymentLabel(row.old_values) }
  const before = row.old_values ?? {}
  const after = row.new_values ?? {}
  const changes: string[] = []
  if (Number(before.amount ?? 0) !== Number(after.amount ?? 0))
    changes.push(`amount ${formatMoney(Number(before.amount ?? 0))} to ${formatMoney(Number(after.amount ?? 0))}`)
  if (before.paid_on !== after.paid_on && before.paid_on && after.paid_on)
    changes.push(`date ${formatCountDate(before.paid_on)} to ${formatCountDate(after.paid_on)}`)
  if (before.method !== after.method) changes.push(`method ${methodLabel(before.method)} to ${methodLabel(after.method)}`)
  if ((before.reference ?? "") !== (after.reference ?? ""))
    changes.push(`reference ${before.reference || "(none)"} to ${after.reference || "(none)"}`)
  if ((before.notes ?? "") !== (after.notes ?? "")) changes.push("notes")
  const receiptChanged = (before.receipt_name ?? "") !== (after.receipt_name ?? "")
  if (receiptChanged && !before.receipt_name && after.receipt_name) {
    return { ...base, action: "Edited", summary: `${paymentLabel(before)}: attached receipt ${after.receipt_name}` }
  }
  if (receiptChanged && before.receipt_name && !after.receipt_name) changes.push("removed receipt")
  else if (receiptChanged) changes.push("replaced receipt")
  return {
    ...base,
    action: "Edited",
    summary: `${paymentLabel(before)}${changes.length ? `: changed ${changes.join(", ")}` : ""}`,
  }
}

export const metadata = {
  title: "Invoice | Admin",
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const { email, supabase, permissions } = await requireAdmin(FINANCE_VIEW)

  const { data: invoice } = await supabase
    .from("invoices")
    .select(
      "id, status, vendor_id, purchase_order_id, invoice_number, invoice_date, subtotal, tax, deposits, discounts, allocate_discounts, total, file_path, file_name, notes, extraction_error, extraction_model, extracted_at, uploaded_by_email, created_at, approved_at, approved_by_email, updated_at, due_date, freight, credits, match_tolerance_pct, match_tolerance_abs, payment_status, amount_paid, dispute_reason, voided_at, void_reason, vendors(name), purchase_orders(order_number)",
    )
    .eq("id", id)
    .maybeSingle()
  if (!invoice) notFound()

  const [{ data: links }, { data: flags }, { data: payments }, { data: candidates }, { data: historyRows }] = await Promise.all([
    supabase
      .from("invoice_purchase_orders")
      .select("purchase_order_id, purchase_orders(order_number, status)")
      .eq("invoice_id", id),
    supabase
      .from("invoice_flags")
      .select("id, kind, detail, status, resolution_note, resolved_by_email, resolved_at, created_at")
      .eq("invoice_id", id)
      .order("created_at"),
    supabase
      .from("invoice_payments")
      .select("id, amount, paid_on, method, reference, notes, created_by_email, receipt_path, receipt_name")
      .eq("invoice_id", id)
      .order("paid_on")
      .order("created_at"),
    supabase
      .from("purchase_orders")
      .select("id, order_number, status")
      .eq("vendor_id", invoice.vendor_id)
      .neq("status", "canceled")
      .order("order_number", { ascending: false })
      .limit(30),
    supabase.rpc("invoice_payment_history", { p_invoice_id: id }),
  ])
  const paymentHistory: PaymentHistoryEntry[] = ((historyRows ?? []) as PaymentAuditRow[]).map(describePaymentChange)
  const receiptPaths = (payments ?? []).map((p) => p.receipt_path).filter((p): p is string => Boolean(p))
  const receiptUrls = new Map<string, string>()
  if (receiptPaths.length) {
    const { data: signedReceipts } = await supabase.storage.from("invoices").createSignedUrls(receiptPaths, 60 * 60)
    for (const s of signedReceipts ?? []) if (s.path && s.signedUrl) receiptUrls.set(s.path, s.signedUrl)
  }
  const linkedOrders: OrderRef[] = (links ?? []).map((l) => {
    const po = (Array.isArray(l.purchase_orders) ? l.purchase_orders[0] : l.purchase_orders) as {
      order_number: number
      status: string
    } | null
    return { id: l.purchase_order_id as string, order_number: po?.order_number ?? 0, status: po?.status ?? "" }
  })
  const linkedIds = linkedOrders.map((o) => o.id)

  const [
    { data: lines },
    { data: vendorItems },
    { data: products },
    { data: history },
    { data: orderLines },
    signed,
    { data: categories },
    { data: subcategories },
  ] = await Promise.all([
      supabase
        .from("invoice_lines")
        .select(
          "id, line_no, line_type, vendor_item_code, description, quantity, unit, unit_name, list_unit_price, unit_discount, unit_price, extended_price, product_id, purchase_order_line_id, match_source",
        )
        .eq("invoice_id", id)
        .order("line_no"),
      supabase.from("vendor_products").select("product_id, vendor_item_code").eq("vendor_id", invoice.vendor_id),
      supabase
        .from("products")
        .select(
          "id, brand, name, container_size, units_per_case, order_unit, vendor_id, status, base_unit, item_units!item_units_product_id_fkey(factor, is_purchase_unit, is_count_unit)",
        )
        .order("brand")
        .order("name"),
      supabase
        .from("product_price_history")
        .select("product_id, unit, list_unit_price, unit_price, cost_per_each, invoice_date, invoice_id")
        .eq("vendor_id", invoice.vendor_id)
        .neq("invoice_id", id)
        .order("invoice_date", { ascending: false })
        .limit(2000),
      linkedIds.length
        ? supabase
            .from("purchase_order_lines")
            .select("id, product_id, received_qty, ordered_qty")
            .in("purchase_order_id", linkedIds)
        : Promise.resolve({ data: [] as { id: string; product_id: string; received_qty: number | null; ordered_qty: number | null }[] }),
      invoice.file_path
        ? supabase.storage.from("invoices").createSignedUrl(invoice.file_path, 60 * 60)
        : Promise.resolve({ data: null }),
      supabase.from("inventory_categories").select("id, name").eq("is_active", true).order("name"),
      supabase
        .from("inventory_subcategories")
        .select("id, category_id, name")
        .eq("is_active", true)
        .order("name"),
    ])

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
  const eachesPerLb = (p: NonNullable<typeof products>[number]) => {
    const lb = poundInBase(p.base_unit)
    if (lb === null) return null
    const packs = ((p.item_units ?? []) as { factor: number | string; is_purchase_unit: boolean; is_count_unit: boolean }[]).map(
      (u) => ({ factor: Number(u.factor), is_purchase_unit: u.is_purchase_unit, is_count_unit: u.is_count_unit }),
    )
    const each = basePerEach(p.base_unit, p.units_per_case, packs)
    return each > 0 ? lb / each : null
  }
  const productOptions: ProductOption[] = (products ?? []).map((p) => ({
    id: p.id,
    label: `${p.brand} ${p.name} (${p.container_size})`,
    units_per_case: p.units_per_case,
    each_per_lb: eachesPerLb(p),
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
  const nameOf = await loadStaffNames(supabase, [
    invoice.uploaded_by_email,
    invoice.approved_by_email,
    ...(flags ?? []).map((f) => f.resolved_by_email),
    ...(payments ?? []).map((p) => p.created_by_email),
  ])

  const controls = (
    <InvoiceControls
      invoice={{
        id: invoice.id,
        status: invoice.status as InvoiceStatus,
        total: num(invoice.total),
        due_date: invoice.due_date,
        freight: num(invoice.freight),
        credits: num(invoice.credits),

        payment_status: (invoice.payment_status ?? "unpaid") as PaymentStatus,
        amount_paid: num(invoice.amount_paid) ?? 0,
        dispute_reason: invoice.dispute_reason,
        voided_at: invoice.voided_at,
        void_reason: invoice.void_reason,
      }}
      linkedOrders={linkedOrders}
      candidateOrders={(candidates ?? []) as OrderRef[]}
      flags={(flags ?? []).map((f) => ({
        id: f.id,
        kind: f.kind,
        detail: f.detail,
        status: f.status as InvoiceFlag["status"],
        resolution_note: f.resolution_note,
        resolved_by: f.resolved_by_email ? (nameOf(f.resolved_by_email) ?? null) : null,
        resolved_at: f.resolved_at,
      }))}
      payments={(payments ?? []).map((p) => ({
        id: p.id,
        amount: num(p.amount) ?? 0,
        paid_on: p.paid_on,
        method: p.method as InvoicePayment["method"],
        reference: p.reference,
        notes: p.notes,
        by: p.created_by_email ? (nameOf(p.created_by_email) ?? null) : null,
        receipt: p.receipt_path
          ? { name: p.receipt_name ?? "Receipt", url: receiptUrls.get(p.receipt_path) ?? null }
          : null,
      }))}
      canPay={hasAny(permissions, "invoices.pay")}
      paymentHistory={paymentHistory}
    />
  )

  const reviewInvoice: ReviewInvoice = {
    id: invoice.id,
    status: invoice.status as InvoiceStatus,
    invoice_number: invoice.invoice_number,
    invoice_date: invoice.invoice_date,
    subtotal: num(invoice.subtotal),
    tax: num(invoice.tax),
    deposits: num(invoice.deposits),
    discounts: num(invoice.discounts),
    freight: num(invoice.freight),
    credits: num(invoice.credits),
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
        fileName={invoice.file_name ?? "Invoice"}
        controls={controls}
        vendorName={vendor?.name ?? "Vendor"}
        catalog={catalog}
      />
    </AdminShell>
  )
}
