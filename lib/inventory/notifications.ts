import "server-only"

import { headers } from "next/headers"
import { Resend } from "resend"
import type { SupabaseClient } from "@supabase/supabase-js"
import { notReceivedLabel } from "@/lib/inventory/format"
import { formatCount, formatNumber, isBaseUnit, type ItemContext } from "@/lib/inventory/units"
import { loadVarianceReport } from "@/lib/inventory/variance"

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
  to?: string
  intro?: string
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

async function send({ subject, heading, details, path, table, to = OPERATIONS_EMAIL, intro }: Notification) {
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
${intro ? `<p style="margin:0 0 16px">${escapeHtml(intro)}</p>` : ""}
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
    ...(intro ? [intro, ""] : []),
    ...rows.map(([label, value]) => `${label}: ${value}`),
    ...(table && table.rows.length > 0 ? ["", ...tableText(table)] : []),
    ...(url ? ["", url] : []),
  ].join("\n")

  try {
    const resend = new Resend(apiKey)
    const { error } = await resend.emails.send({
      from: `Stubborn Goat Inventory <inventory@${domain}>`,
      to,
      subject,
      html,
      text,
    })
    if (error) console.error("Operations email failed:", error.message)
  } catch (err) {
    console.error("Operations email failed:", err instanceof Error ? err.message : err)
  }
}

interface RoutineSummary {
  name: string
  locations: { name: string } | null
}

interface Staff {
  user_id: string
  display_name: string | null
  email: string
}

async function loadStaff(supabase: SupabaseClient, userId: string) {
  const { data } = await supabase.rpc("assignable_staff")
  return ((data ?? []) as Staff[]).find((s) => s.user_id === userId) ?? null
}

async function loadRoutine(supabase: SupabaseClient, routineId: string) {
  const { data } = await supabase
    .from("count_routines")
    .select("name, locations(name)")
    .eq("id", routineId)
    .maybeSingle()
  return (data as unknown as RoutineSummary | null) ?? null
}

function greeting(staff: Staff) {
  const name = staff.display_name?.trim().split(/\s+/)[0]
  return name ? `Hi ${name},` : "Hi,"
}

interface AssignmentEmail {
  supabase: SupabaseClient
  userId: string
  routineId: string
  assignedBy: string
}

/** An open checklist was reassigned to this person. */
export async function notifyRunAssigned({ supabase, userId, routineId, assignedBy, runId, dueOn }: AssignmentEmail & { runId: string; dueOn: string }) {
  const [staff, routine] = await Promise.all([loadStaff(supabase, userId), loadRoutine(supabase, routineId)])
  if (!staff || !routine) return
  await send({
    to: staff.email,
    subject: `You're assigned: ${routine.name}, ${formatDay(dueOn)}`,
    heading: "You've been assigned an inventory",
    intro: `${greeting(staff)} ${assignedBy} assigned you this checklist. It's open now.`,
    details: [
      ["Routine", routine.name],
      ["Location", routine.locations?.name],
      ["Due", formatDay(dueOn)],
      ["Assigned by", assignedBy],
    ],
    path: `/admin/inventory/checklists/${runId}`,
  })
}

/** The daily job opened a checklist assigned to this person. */
export async function notifyRunReady(run: {
  runId: string
  dueOn: string
  routineName: string
  locationName: string | null
  email: string
  displayName: string | null
}) {
  const staff: Staff = { user_id: "", email: run.email, display_name: run.displayName }
  await send({
    to: run.email,
    subject: `Inventory ready: ${run.routineName}, ${formatDay(run.dueOn)}`,
    heading: "Your inventory is ready",
    intro: `${greeting(staff)} this checklist is open and assigned to you.`,
    details: [
      ["Routine", run.routineName],
      ["Location", run.locationName],
      ["Due", formatDay(run.dueOn)],
    ],
    path: `/admin/inventory/checklists/${run.runId}`,
  })
}

/** A checklist is still open late in the day. Unassigned ones go to operations. */
export async function notifyRunReminder(run: {
  runId: string
  dueOn: string
  today: string
  routineName: string
  locationName: string | null
  email: string | null
  displayName: string | null
}) {
  const overdue = run.dueOn < run.today
  const status = overdue ? `overdue since ${formatDay(run.dueOn)}` : "due today"
  const staff: Staff = { user_id: "", email: run.email ?? "", display_name: run.displayName }
  await send({
    to: run.email ?? undefined,
    subject: `Reminder: ${run.routineName} is ${status}`,
    heading: overdue ? "This inventory is overdue" : "This inventory isn't finished yet",
    intro: run.email
      ? `${greeting(staff)} this checklist assigned to you is still open.`
      : "This checklist is still open and nobody is assigned to it.",
    details: [
      ["Routine", run.routineName],
      ["Location", run.locationName],
      ["Due", formatDay(run.dueOn)],
      ["Assigned to", run.email ? staffName(staff) : "Nobody"],
    ],
    path: `/admin/inventory/checklists/${run.runId}`,
  })
}

/** This person was pre-assigned to cover a future date. */
export async function notifyDateCovered({ supabase, userId, routineId, assignedBy, dueOn }: AssignmentEmail & { dueOn: string }) {
  const [staff, routine] = await Promise.all([loadStaff(supabase, userId), loadRoutine(supabase, routineId)])
  if (!staff || !routine) return
  await send({
    to: staff.email,
    subject: `You're covering ${routine.name} on ${formatDay(dueOn)}`,
    heading: "You're covering an upcoming inventory",
    intro: `${greeting(staff)} ${assignedBy} scheduled you to do this inventory. It will show up on your checklists that day.`,
    details: [
      ["Routine", routine.name],
      ["Location", routine.locations?.name],
      ["Date", formatDay(dueOn)],
      ["Assigned by", assignedBy],
    ],
    path: "/admin/inventory/checklists",
  })
}

/** This person became the default owner of a routine. */
export async function notifyRoutineOwner({ supabase, userId, routineId, assignedBy, schedule }: AssignmentEmail & { schedule: string }) {
  const [staff, routine] = await Promise.all([loadStaff(supabase, userId), loadRoutine(supabase, routineId)])
  if (!staff || !routine) return
  await send({
    to: staff.email,
    subject: `You're now responsible for ${routine.name}`,
    heading: "You're responsible for an inventory routine",
    intro: `${greeting(staff)} ${assignedBy} made you the default person for this routine. Each new checklist will be assigned to you unless someone else is scheduled to cover it.`,
    details: [
      ["Routine", routine.name],
      ["Location", routine.locations?.name],
      ["Schedule", schedule],
      ["Assigned by", assignedBy],
    ],
    path: "/admin/inventory/checklists",
  })
}

function staffName(staff: Staff) {
  return staff.display_name?.trim() || staff.email
}

type UnassignedScope = { kind: "run"; runId: string; dueOn: string } | { kind: "date"; dueOn: string } | { kind: "routine" }

/** This person was taken off a checklist, a covered date, or a routine's default. */
export async function notifyUnassigned({
  supabase,
  userId,
  routineId,
  assignedBy,
  newAssigneeId,
  scope,
}: AssignmentEmail & { newAssigneeId: string | null; scope: UnassignedScope }) {
  const [{ data: staffList }, routine] = await Promise.all([
    supabase.rpc("assignable_staff"),
    loadRoutine(supabase, routineId),
  ])
  const all = (staffList ?? []) as Staff[]
  const staff = all.find((s) => s.user_id === userId)
  if (!staff || !routine) return
  const replacement = newAssigneeId ? all.find((s) => s.user_id === newAssigneeId) : null
  const takenBy = replacement ? staffName(replacement) : "No one yet"
  const day = scope.kind === "routine" ? null : formatDay(scope.dueOn)

  const copy =
    scope.kind === "routine"
      ? {
          subject: `You're no longer responsible for ${routine.name}`,
          heading: "You're no longer the default for an inventory routine",
          intro: `${greeting(staff)} ${assignedBy} changed the default person for this routine. New checklists won't be assigned to you, unless you're scheduled to cover a date.`,
        }
      : scope.kind === "run"
        ? {
            subject: `You're off ${routine.name}, ${day}`,
            heading: "An inventory was reassigned",
            intro: `${greeting(staff)} ${assignedBy} reassigned this checklist. You don't need to do it.`,
          }
        : {
            subject: `You're off ${routine.name} on ${day}`,
            heading: "An upcoming inventory was reassigned",
            intro: `${greeting(staff)} ${assignedBy} changed who's doing this inventory. You don't need to do it that day.`,
          }

  await send({
    to: staff.email,
    ...copy,
    details: [
      ["Routine", routine.name],
      ["Location", routine.locations?.name],
      [scope.kind === "run" ? "Due" : "Date", day],
      ["Now assigned to", takenBy],
      ["Changed by", assignedBy],
    ],
    path: scope.kind === "run" ? `/admin/inventory/checklists/${scope.runId}` : "/admin/inventory/checklists",
  })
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

interface ProductUnits {
  id: string
  base_unit: string
  count_unit_id: string | null
  item_units: { id: string; name: string; factor: number | string }[] | null
}

/** Loads each product's packs so quantities read as bottles and cases instead of mL. */
async function loadItemContexts(supabase: SupabaseClient, productIds: string[]) {
  const contexts = new Map<string, ItemContext>()
  if (productIds.length === 0) return contexts
  const { data, error } = await supabase
    .from("products")
    .select("id, base_unit, count_unit_id, item_units!item_units_product_id_fkey(id, name, factor)")
    .in("id", productIds)
  if (error) {
    console.error("Loading item units for count email failed:", error.message)
    return contexts
  }
  for (const p of (data ?? []) as unknown as ProductUnits[]) {
    if (!isBaseUnit(p.base_unit)) continue
    const units = (p.item_units ?? []).map((u) => ({ id: u.id, name: u.name, factor: Number(u.factor) }))
    contexts.set(p.id, {
      baseUnit: p.base_unit,
      units,
      countUnitName: units.find((u) => u.id === p.count_unit_id)?.name ?? null,
    })
  }
  return contexts
}

function quantity(qty: number, unit: string, item: ItemContext | undefined) {
  return item ? formatCount(qty, item) : `${formatNumber(Number(qty.toFixed(2)))} ${unit}`
}

/**
 * Sent after a count is submitted. Counters are never asked about differences;
 * this is where a manager sees them, with what was logged since the last count.
 */
export async function notifyCountFinalized(supabase: SupabaseClient, countId: string) {
  const [{ data: count }, report] = await Promise.all([
    supabase
      .from("inventory_counts")
      .select("cutoff_at, notes, submitted_by_email, locations(name)")
      .eq("id", countId)
      .maybeSingle(),
    loadVarianceReport(supabase, countId),
  ])
  if (!count || !report) return
  const location = (count.locations as unknown as { name: string } | null)?.name ?? "Unknown location"
  const flagged = report.filter((r) => r.flagged).sort((a, b) => Math.abs(b.variance) - Math.abs(a.variance))
  const asOf = formatDateTime(count.cutoff_at)
  const items = await loadItemContexts(
    supabase,
    flagged.map((r) => r.product_id),
  )

  await send({
    subject: flagged.length
      ? `Count review: ${flagged.length} large difference${flagged.length === 1 ? "" : "s"} at ${location}`
      : `Count completed: ${location}, no large differences`,
    heading: flagged.length ? "A count has differences to review" : "A count was completed",
    intro: flagged.length
      ? "Stock has already been set to what was counted. These items moved more than expected since the last count."
      : undefined,
    details: [
      ["Location", location],
      ["Stock as of", asOf],
      ["Items counted", report.length],
      ["Large differences", flagged.length],
      ["Submitted by", count.submitted_by_email],
      ["Note", count.notes],
    ],
    table: {
      title: "Large differences",
      columns: ["Item", "Counted", "Expected", "Difference", "Received since last count", "On order"],
      rows: flagged.map((r) => {
        const item = items.get(r.product_id)
        return [
          r.product_label,
          quantity(r.counted, r.base_unit, item),
          quantity(r.expected, r.base_unit, item),
          `${r.variance > 0 ? "+" : ""}${quantity(r.variance, r.base_unit, item)}`,
          quantity(r.received, r.base_unit, item),
          quantity(r.pending, r.base_unit, item),
        ]
      }),
    },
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
