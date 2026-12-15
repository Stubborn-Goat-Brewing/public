import "server-only"

import { headers } from "next/headers"
import { Resend } from "resend"
import type { SupabaseClient } from "@supabase/supabase-js"
import { notReceivedLabel } from "@/lib/inventory/format"

const OPERATIONS_EMAIL = "operations@stubborngoatbrewing.com"

type Detail = [label: string, value: string | number | null | undefined]

interface ItemTable {
  title: string
  columns: string[]
  rows: string[][]
}

interface Notification {
  subject: string
  heading: string
  details: Detail[]
  path: string
  table?: ItemTable
}

function tableHtml({ title, columns, rows }: ItemTable) {
  const cell = "padding:6px 10px;border-bottom:1px solid #e5e5e5;text-align:left;vertical-align:top"
  return `<h3 style="margin:24px 0 8px">${escapeHtml(title)}</h3>
<table cellpadding="0" style="border-collapse:collapse;font-size:14px">
<thead><tr>${columns.map((c) => `<th style="${cell};color:#666;font-weight:600">${escapeHtml(c)}</th>`).join("")}</tr></thead>
<tbody>${rows.map((r) => `<tr>${r.map((v) => `<td style="${cell}">${escapeHtml(v)}</td>`).join("")}</tr>`).join("")}</tbody>
</table>`
}

function tableText({ title, columns, rows }: ItemTable) {
  return [title, ...rows.map((r) => `- ${r.map((v, i) => (i === 0 ? v : `${columns[i]}: ${v}`)).join(" | ")}`)]
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

async function siteOrigin() {
  const h = await headers()
  const host = h.get("x-forwarded-host") ?? h.get("host")
  if (!host) return null
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https")
  return `${proto}://${host}`
}

function formatDateTime(value: string | null | undefined) {
  if (!value) return null
  return new Date(value).toLocaleString("en-US", {
    timeZone: "America/New_York",
    dateStyle: "medium",
    timeStyle: "short",
  })
}

function formatDay(value: string | null | undefined) {
  if (!value) return null
  return new Date(`${value}T12:00:00Z`).toLocaleDateString("en-US", { dateStyle: "medium", timeZone: "UTC" })
}

async function send({ subject, heading, details, path, table }: Notification) {
  const apiKey = process.env.RESEND_API_KEY
  const domain = process.env.RESEND_EMAIL_DOMAIN
  if (!apiKey || !domain) {
    console.error("Operations email skipped: Resend is not configured.")
    return
  }

  const origin = await siteOrigin()
  const url = origin ? `${origin}${path}` : null
  const rows = details.filter(([, value]) => value !== null && value !== undefined && value !== "")

  const html = `<!doctype html><html><body style="font-family:Arial,sans-serif;color:#1f1f1f;line-height:1.5">
<h2 style="margin:0 0 16px">${escapeHtml(heading)}</h2>
<table cellpadding="6" style="border-collapse:collapse">${rows
    .map(
      ([label, value]) =>
        `<tr><td style="color:#666;padding-right:16px;vertical-align:top">${escapeHtml(label)}</td><td>${escapeHtml(String(value))}</td></tr>`,
    )
    .join("")}</table>
${table && table.rows.length > 0 ? tableHtml(table) : ""}
${url ? `<p style="margin-top:20px"><a href="${escapeHtml(url)}">View in admin</a></p>` : ""}
</body></html>`

  const text = [
    heading,
    "",
    ...rows.map(([label, value]) => `${label}: ${value}`),
    ...(table && table.rows.length > 0 ? ["", ...tableText(table)] : []),
    ...(url ? ["", url] : []),
  ].join("\n")

  try {
    const resend = new Resend(apiKey)
    const { error } = await resend.emails.send({
      from: `Stubborn Goat Inventory <inventory@${domain}>`,
      to: OPERATIONS_EMAIL,
      subject,
      html,
      text,
    })
    if (error) console.error("Operations email failed:", error.message)
  } catch (err) {
    console.error("Operations email failed:", err instanceof Error ? err.message : err)
  }
}

export async function notifyCountSubmitted(supabase: SupabaseClient, countId: string) {
  const [{ data: count }, { count: itemCount }] = await Promise.all([
    supabase
      .from("inventory_counts")
      .select("count_date, notes, submitted_at, submitted_by_email, locations(name)")
      .eq("id", countId)
      .maybeSingle(),
    supabase.from("inventory_count_lines").select("id", { count: "exact", head: true }).eq("count_id", countId),
  ])
  if (!count) return
  const location = (count.locations as unknown as { name: string } | null)?.name ?? "Unknown location"

  await send({
    subject: `Inventory count submitted: ${location}, ${formatDay(count.count_date)}`,
    heading: "An inventory count was submitted",
    details: [
      ["Location", location],
      ["Count date", formatDay(count.count_date)],
      ["Items counted", itemCount],
      ["Submitted by", count.submitted_by_email],
      ["Submitted at", formatDateTime(count.submitted_at)],
      ["Notes", count.notes],
    ],
    path: `/admin/inventory/counts/${countId}`,
  })
}

interface OrderSummary {
  order_number: number
  notes: string | null
  ordering_completed_at: string | null
  ordering_completed_by_email: string | null
  closed_at: string | null
  closed_by_email: string | null
  locations: { name: string } | null
}

interface OrderLineSummary {
  product_name: string | null
  container_size: string | null
  vendor: string | null
  ordered_unit: "case" | "each" | null
  units_per_case: number | null
  ordered_qty: number | null
  received_qty: number | null
  not_received_reason: string | null
  not_received_note: string | null
}

function qtyLabel(qty: number, unit: "case" | "each") {
  const n = Number.isInteger(qty) ? String(qty) : qty.toFixed(2).replace(/\.?0+$/, "")
  if (unit === "case") return `${n} ${qty === 1 ? "case" : "cases"}`
  return `${n} each`
}

// ordered_qty and received_qty are both stored in eaches; ordered_unit only controls display.
function displayQty(eaches: number, l: OrderLineSummary) {
  const unit = l.ordered_unit ?? "each"
  const upc = Math.max(l.units_per_case ?? 1, 1)
  return qtyLabel(unit === "case" ? eaches / upc : eaches, unit)
}

function itemLabel(l: OrderLineSummary) {
  return [l.product_name ?? "Unnamed item", l.container_size].filter(Boolean).join(", ")
}

function byVendorThenName(a: OrderLineSummary, b: OrderLineSummary) {
  return (a.vendor ?? "").localeCompare(b.vendor ?? "") || (a.product_name ?? "").localeCompare(b.product_name ?? "")
}

function orderedItemRows(lines: OrderLineSummary[]) {
  return [...lines]
    .sort(byVendorThenName)
    .map((l) => [itemLabel(l), l.vendor ?? "No vendor", displayQty(l.ordered_qty ?? 0, l)])
}

function shortItemRows(lines: OrderLineSummary[]) {
  return lines
    .filter((l) => l.received_qty === null || l.received_qty < (l.ordered_qty ?? 0))
    .sort(byVendorThenName)
    .map((l) => [
      itemLabel(l),
      l.vendor ?? "No vendor",
      displayQty(l.ordered_qty ?? 0, l),
      l.received_qty === null ? "Not entered" : displayQty(l.received_qty, l),
      notReceivedLabel(l.not_received_reason, l.not_received_note) || "No reason given",
    ])
}

async function loadOrder(supabase: SupabaseClient, poId: string) {
  const [{ data: order }, { data: lines }] = await Promise.all([
    supabase
      .from("purchase_orders")
      .select(
        "order_number, notes, ordering_completed_at, ordering_completed_by_email, closed_at, closed_by_email, locations(name)",
      )
      .eq("id", poId)
      .maybeSingle(),
    supabase
      .from("purchase_order_lines")
      .select(
        "product_name, container_size, vendor, ordered_unit, units_per_case, ordered_qty, received_qty, not_received_reason, not_received_note",
      )
      .eq("purchase_order_id", poId),
  ])
  if (!order) return null
  const ordered = ((lines ?? []) as OrderLineSummary[]).filter((l) => (l.ordered_qty ?? 0) > 0)
  return { order: order as unknown as OrderSummary, ordered }
}

export async function notifyOrderSubmitted(supabase: SupabaseClient, poId: string) {
  const loaded = await loadOrder(supabase, poId)
  if (!loaded) return
  const { order, ordered } = loaded
  const location = order.locations?.name ?? "Unknown location"

  await send({
    table: {
      title: "Order summary",
      columns: ["Item", "Vendor", "Ordered"],
      rows: orderedItemRows(ordered),
    },
    subject: `Order #${order.order_number} submitted: ${location}`,
    heading: `Order #${order.order_number} was submitted`,
    details: [
      ["Location", location],
      ["Items ordered", ordered.length],
      ["Submitted by", order.ordering_completed_by_email],
      ["Submitted at", formatDateTime(order.ordering_completed_at)],
      ["Notes", order.notes],
    ],
    path: `/admin/inventory/orders/${poId}`,
  })
}

export async function notifyOrderClosed(supabase: SupabaseClient, poId: string) {
  const loaded = await loadOrder(supabase, poId)
  if (!loaded) return
  const { order, ordered } = loaded
  const location = order.locations?.name ?? "Unknown location"
  const shortRows = shortItemRows(ordered)
  const short = shortRows.length

  await send({
    table: {
      title: "Items not received in full",
      columns: ["Item", "Vendor", "Ordered", "Received", "Reason"],
      rows: shortRows,
    },
    subject: `Order #${order.order_number} closed: ${location}`,
    heading: `Order #${order.order_number} was closed`,
    details: [
      ["Location", location],
      ["Items ordered", ordered.length],
      ["Received in full", ordered.length - short],
      ["Short or not received", short],
      ["Closed by", order.closed_by_email],
      ["Closed at", formatDateTime(order.closed_at)],
      ["Notes", order.notes],
    ],
    path: `/admin/inventory/orders/${poId}`,
  })
}
