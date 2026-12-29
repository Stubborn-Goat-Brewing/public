import type { SupabaseClient } from "@supabase/supabase-js"
import { FINANCE_VIEW, hasAny, INVENTORY_VIEW, type Permission } from "@/lib/admin/permissions"
import { CONDITION_LABELS, DECREASE_LABELS, type StockCondition } from "@/lib/inventory/stock"
import { INVENTORY_TZ } from "@/lib/inventory/format"
import { isRunOverdue } from "@/lib/inventory/routines"
import { displayUnitOf, isBaseUnit } from "@/lib/inventory/units"

export type CellValue = string | number | null

export interface ReportColumn {
  key: string
  label: string
  kind?: "text" | "number" | "money" | "date" | "percent"
}

export interface ReportResult {
  columns: ReportColumn[]
  rows: Record<string, CellValue>[]
  /** Optional totals shown under the table and included in the CSV. */
  summary?: { label: string; value: string }[]
}

export const REPORT_GROUPS = ["Inventory", "Ordering", "Finance"] as const
export type ReportGroup = (typeof REPORT_GROUPS)[number]

export const REPORTS = [
  { key: "stock", group: "Inventory", label: "Stock on hand", description: "Usable and held stock per item and location.", permission: INVENTORY_VIEW, ranged: false },
  { key: "low", group: "Inventory", label: "Low and out", description: "Stocked items at or below their low-stock threshold.", permission: INVENTORY_VIEW, ranged: false },
  { key: "expiry", group: "Inventory", label: "Expiry", description: "Lots with stock that are expired or expiring soon.", permission: INVENTORY_VIEW, ranged: false },
  { key: "valuation", group: "Inventory", label: "Valuation", description: "Usable stock at the latest known cost, split by consumable and reusable.", permission: ["inventory.manage", "orders.manage"], ranged: false },
  { key: "adjustments", group: "Inventory", label: "Waste and adjustments", description: "Waste, breakage, loss, and count adjustments.", permission: ["inventory.manage", "inventory.adjust"], ranged: true },
  { key: "discrepancies", group: "Inventory", label: "Count discrepancies", description: "Counted lines that differed from the expected quantity.", permission: ["inventory.manage"], ranged: true },
  { key: "overdue", group: "Inventory", label: "Overdue counts", description: "Scheduled count routines past their due date.", permission: INVENTORY_VIEW, ranged: false },
  { key: "outstanding", group: "Ordering", label: "On order", description: "Ordered quantities not yet received.", permission: ["orders.manage"], ranged: false },
  { key: "prices", group: "Ordering", label: "Price changes", description: "Supplier cost history from approved invoices.", permission: ["orders.manage"], ranged: true },
  { key: "invoices", group: "Finance", label: "Invoice follow-up", description: "Unpaid, overdue, flagged, or unlinked invoices.", permission: FINANCE_VIEW, ranged: false },
] as const satisfies readonly { key: string; group: ReportGroup; label: string; description: string; permission: readonly Permission[]; ranged: boolean }[]

export type ReportKey = (typeof REPORTS)[number]["key"]
export const RANGES = [30, 90, 365] as const
export type RangeDays = (typeof RANGES)[number]

export function visibleReports(held: readonly Permission[]) {
  return REPORTS.filter((r) => hasAny(held, [...r.permission]))
}

export function parseRange(value: string | undefined): RangeDays {
  const n = Number(value)
  return (RANGES as readonly number[]).includes(n) ? (n as RangeDays) : 90
}

type Ctx = { supabase: SupabaseClient; locationId: number | null; rangeDays: RangeDays }

interface ProductInfo {
  id: string
  label: string
  category: string
  kind: string
  /** The unit quantities are shown in: a bottle for liquor and wine, otherwise the base unit. */
  baseUnit: string
  /** Base units in one display unit, e.g. 750 for a 750 mL bottle. */
  perUnit: number
  status: string
  expiryWarningDays: number | null
}

const n = (v: unknown) => (v === null || v === undefined ? null : Number(v))
const round = (v: number | null, d = 2) => (v === null || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d)

function todayIso() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: INVENTORY_TZ }).format(new Date())
}

function sinceIso(days: number) {
  return new Date(Date.now() - days * 86_400_000).toISOString()
}

function check<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message)
  return (res.data ?? []) as T
}

async function loadProducts(supabase: SupabaseClient) {
  const rows = check(
    await supabase
      .from("products")
      .select(
        "id, brand, name, status, item_kind, base_unit, count_unit_id, expiry_warning_days, inventory_categories(name), item_units!item_units_product_id_fkey(id, name, factor)",
      )
      .order("sort_order")
      .order("brand"),
  ) as unknown as {
    id: string
    brand: string | null
    name: string
    status: string
    item_kind: string
    base_unit: string
    count_unit_id: string | null
    expiry_warning_days: number | null
    inventory_categories: { name: string } | null
    item_units: { id: string; name: string; factor: number }[] | null
  }[]
  return new Map<string, ProductInfo>(
    rows.map((p) => {
      const units = (p.item_units ?? []).map((u) => ({ id: u.id, name: u.name, factor: Number(u.factor) }))
      const display = isBaseUnit(p.base_unit)
        ? displayUnitOf({ baseUnit: p.base_unit, units, countUnitName: units.find((u) => u.id === p.count_unit_id)?.name })
        : null
      return [
        p.id,
        {
          id: p.id,
          label: [p.brand, p.name].filter(Boolean).join(" "),
          category: p.inventory_categories?.name ?? "Uncategorized",
          kind: p.item_kind,
          baseUnit: display?.name ?? p.base_unit,
          perUnit: display?.factor ?? 1,
          status: p.status,
          expiryWarningDays: p.expiry_warning_days,
        },
      ]
    }),
  )
}

/** A base quantity in the item's display unit: bottles to the tenth for liquor and wine. */
function qtyIn(p: ProductInfo | undefined, qtyBase: number | null) {
  if (qtyBase === null) return null
  if (!p || p.perUnit === 1) return round(qtyBase)
  return round(qtyBase / p.perUnit, 1)
}

async function loadNames(supabase: SupabaseClient) {
  const [locations, vendors] = await Promise.all([
    supabase.from("locations").select("id, name"),
    supabase.from("vendors").select("id, name"),
  ])
  return {
    location: new Map((check(locations) as { id: number; name: string }[]).map((l) => [l.id, l.name])),
    vendor: new Map((check(vendors) as { id: string; name: string }[]).map((v) => [v.id, v.name])),
  }
}

type Balance = { product_id: string; location_id: number; lot_id: string | null; condition: StockCondition; qty_base: number }

async function loadBalances({ supabase, locationId }: Ctx) {
  let q = supabase.from("stock_balances").select("product_id, location_id, lot_id, condition, qty_base")
  if (locationId) q = q.eq("location_id", locationId)
  return (check(await q) as Balance[]).map((b) => ({ ...b, qty_base: Number(b.qty_base) })).filter((b) => b.qty_base !== 0)
}

function sumBy<K>(rows: Balance[], key: (b: Balance) => K, filter: (b: Balance) => boolean = () => true) {
  const out = new Map<K, number>()
  for (const b of rows) if (filter(b)) out.set(key(b), (out.get(key(b)) ?? 0) + b.qty_base)
  return out
}

async function stockReport(ctx: Ctx): Promise<ReportResult> {
  const [products, names, balances] = await Promise.all([loadProducts(ctx.supabase), loadNames(ctx.supabase), loadBalances(ctx)])
  const groups = new Map<string, { product: string; location: number; byCondition: Partial<Record<StockCondition, number>> }>()
  for (const b of balances) {
    const k = `${b.product_id}:${b.location_id}`
    const g = groups.get(k) ?? { product: b.product_id, location: b.location_id, byCondition: {} }
    g.byCondition[b.condition] = (g.byCondition[b.condition] ?? 0) + b.qty_base
    groups.set(k, g)
  }
  const rows = [...groups.values()]
    .map((g) => {
      const p = products.get(g.product)
      const held = Object.entries(g.byCondition)
        .filter(([c, q]) => c !== "usable" && q)
        .map(([c, q]) => `${CONDITION_LABELS[c as StockCondition]} ${qtyIn(p, q as number)}`)
        .join("; ")
      return {
        item: p?.label ?? "Unknown item",
        category: p?.category ?? "",
        kind: p?.kind === "reusable" ? "Reusable" : "Consumable",
        location: names.location.get(g.location) ?? "",
        usable: qtyIn(p, g.byCondition.usable ?? 0),
        held: held || null,
        unit: p?.baseUnit ?? "",
      }
    })
    .sort((a, b) => a.category.localeCompare(b.category) || a.item.localeCompare(b.item) || a.location.localeCompare(b.location))
  return {
    columns: [
      { key: "item", label: "Item" },
      { key: "category", label: "Category" },
      { key: "kind", label: "Kind" },
      { key: "location", label: "Location" },
      { key: "usable", label: "Usable", kind: "number" },
      { key: "unit", label: "Unit" },
      { key: "held", label: "Not usable" },
    ],
    rows,
  }
}

export async function lowStockRows(ctx: Ctx) {
  let q = ctx.supabase
    .from("product_locations")
    .select("product_id, location_id, low_stock_threshold, target_qty_base, par_level")
    .eq("is_stocked", true)
  if (ctx.locationId) q = q.eq("location_id", ctx.locationId)
  const [settings, products, names, balances] = await Promise.all([q, loadProducts(ctx.supabase), loadNames(ctx.supabase), loadBalances(ctx)])
  const usable = sumBy(balances, (b) => `${b.product_id}:${b.location_id}`, (b) => b.condition === "usable")
  const rows: { item: string; location: string; usable: number | null; threshold: number | null; target: number | null; unit: string; status: "Out" | "Low" }[] = []
  for (const s of check(settings) as { product_id: string; location_id: number; low_stock_threshold: number | null; target_qty_base: number | null; par_level: number | null }[]) {
    const p = products.get(s.product_id)
    if (!p || p.status !== "carry") continue
    const qty = round(usable.get(`${s.product_id}:${s.location_id}`) ?? 0) ?? 0
    const threshold = n(s.low_stock_threshold)
    const status = qty <= 0 ? "Out" : threshold !== null && qty <= threshold ? "Low" : null
    if (!status) continue
    rows.push({
      item: p.label,
      location: names.location.get(s.location_id) ?? "",
      usable: qtyIn(p, qty),
      threshold: qtyIn(p, threshold),
      target: qtyIn(p, n(s.target_qty_base)),
      unit: p.baseUnit,
      status,
    })
  }
  return rows.sort((a, b) => (a.status === b.status ? a.item.localeCompare(b.item) : a.status === "Out" ? -1 : 1))
}

async function lowReport(ctx: Ctx): Promise<ReportResult> {
  const rows = await lowStockRows(ctx)
  return {
    columns: [
      { key: "status", label: "Status" },
      { key: "item", label: "Item" },
      { key: "location", label: "Location" },
      { key: "usable", label: "Usable", kind: "number" },
      { key: "threshold", label: "Low at", kind: "number" },
      { key: "target", label: "Target", kind: "number" },
      { key: "unit", label: "Unit" },
    ],
    rows,
    summary: [
      { label: "Out", value: String(rows.filter((r) => r.status === "Out").length) },
      { label: "Low", value: String(rows.filter((r) => r.status === "Low").length) },
    ],
  }
}

type OrderLineUnit = {
  id: string
  ordered_qty: number | null
  ordered_unit: string | null
  units_per_case: number | null
  unit_factor: number | null
  purchase_unit_name: string | null
  ordered_qty_base: number | null
}

/** The unit a line was ordered in, and how many base units one of it holds. */
export function orderedUnit(line: OrderLineUnit | undefined, orderedBase: number, baseUnit: string): { label: string; factor: number } {
  if (!line) return { label: baseUnit, factor: 1 }
  const factor = Number(line.unit_factor)
  if (line.ordered_qty_base !== null && factor > 0) {
    return { label: line.purchase_unit_name || baseUnit, factor }
  }
  // Older orders saved the quantity in eaches; the chosen case/each unit was only how it was entered.
  const eaches = Number(line.ordered_qty)
  if (!(eaches > 0) || !(orderedBase > 0)) return { label: baseUnit, factor: 1 }
  const perEach = orderedBase / eaches
  const perCase = Math.max(Number(line.units_per_case) || 1, 1)
  if (line.ordered_unit === "case" && eaches % perCase === 0) {
    return { label: `case of ${perCase}`, factor: perEach * perCase }
  }
  return { label: "each", factor: perEach }
}

async function outstandingReport(ctx: Ctx): Promise<ReportResult> {
  let q = ctx.supabase
    .from("po_line_status")
    .select("line_id, purchase_order_id, location_id, vendor_id, status, product_id, ordered_base, received_base, outstanding_base")
    .gt("outstanding_base", 0)
    .eq("status", "ordered")
  if (ctx.locationId) q = q.eq("location_id", ctx.locationId)
  const [lines, products, names] = await Promise.all([q, loadProducts(ctx.supabase), loadNames(ctx.supabase)])
  const lineRows = check(lines) as { line_id: string; purchase_order_id: string; location_id: number; vendor_id: string | null; product_id: string; ordered_base: number; received_base: number; outstanding_base: number }[]
  const orderIds = [...new Set(lineRows.map((l) => l.purchase_order_id))]
  const lineIds = lineRows.map((l) => l.line_id)
  const [orders, orderLines] = await Promise.all([
    orderIds.length
      ? (check(await ctx.supabase.from("purchase_orders").select("id, order_number, ordering_completed_at").in("id", orderIds)) as { id: string; order_number: number; ordering_completed_at: string | null }[])
      : [],
    lineIds.length
      ? (check(
          await ctx.supabase
            .from("purchase_order_lines")
            .select("id, ordered_qty, ordered_unit, units_per_case, unit_factor, purchase_unit_name, ordered_qty_base")
            .in("id", lineIds),
        ) as OrderLineUnit[])
      : [],
  ])
  const orderById = new Map(orders.map((o) => [o.id, o]))
  const unitByLine = new Map(orderLines.map((l) => [l.id, l]))
  return {
    columns: [
      { key: "order", label: "Order" },
      { key: "ordered_on", label: "Ordered", kind: "date" },
      { key: "vendor", label: "Supplier" },
      { key: "location", label: "Location" },
      { key: "item", label: "Item" },
      { key: "ordered", label: "Ordered", kind: "number" },
      { key: "received", label: "Received", kind: "number" },
      { key: "outstanding", label: "Outstanding", kind: "number" },
      { key: "unit", label: "Unit" },
    ],
    rows: lineRows
      .map((l) => {
        const o = orderById.get(l.purchase_order_id)
        const p = products.get(l.product_id)
        const ordered = Number(l.ordered_base)
        const raw = orderedUnit(unitByLine.get(l.line_id), ordered, p?.baseUnit ?? "")
        const u = raw.factor === 1 && raw.label === p?.baseUnit ? { label: raw.label, factor: p.perUnit } : raw
        return {
          order: o ? `#${o.order_number}` : "",
          ordered_on: o?.ordering_completed_at ?? null,
          vendor: (l.vendor_id && names.vendor.get(l.vendor_id)) || "",
          location: names.location.get(l.location_id) ?? "",
          item: p?.label ?? "Unknown item",
          ordered: round(ordered / u.factor),
          received: round(Number(l.received_base) / u.factor),
          outstanding: round(Number(l.outstanding_base) / u.factor),
          unit: u.label,
        }
      })
      .sort((a, b) => a.order.localeCompare(b.order, undefined, { numeric: true }) || a.item.localeCompare(b.item)),
  }
}

export async function expiryRows(ctx: Ctx) {
  const today = todayIso()
  let q = ctx.supabase.from("stock_lots").select("id, product_id, location_id, received_on, opened_on, expires_on").not("expires_on", "is", null)
  if (ctx.locationId) q = q.eq("location_id", ctx.locationId)
  const [lots, products, names, balances] = await Promise.all([q, loadProducts(ctx.supabase), loadNames(ctx.supabase), loadBalances(ctx)])
  const qtyByLot = sumBy(balances, (b) => b.lot_id, (b) => b.lot_id !== null && (b.condition === "usable" || b.condition === "expired"))
  const rows = []
  for (const lot of check(lots) as { id: string; product_id: string; location_id: number; received_on: string | null; opened_on: string | null; expires_on: string }[]) {
    const qty = round(qtyByLot.get(lot.id) ?? 0) ?? 0
    if (qty <= 0) continue
    const p = products.get(lot.product_id)
    const daysLeft = Math.round((Date.parse(lot.expires_on) - Date.parse(today)) / 86_400_000)
    const warn = p?.expiryWarningDays ?? 7
    if (daysLeft > warn) continue
    rows.push({
      status: daysLeft < 0 ? "Expired" : daysLeft === 0 ? "Expires today" : "Expiring",
      item: p?.label ?? "Unknown item",
      location: names.location.get(lot.location_id) ?? "",
      expires_on: lot.expires_on,
      days_left: daysLeft,
      received_on: lot.received_on,
      opened_on: lot.opened_on,
      qty: qtyIn(p, qty),
      unit: p?.baseUnit ?? "",
    })
  }
  return rows.sort((a, b) => a.days_left - b.days_left)
}

async function expiryReport(ctx: Ctx): Promise<ReportResult> {
  return {
    columns: [
      { key: "status", label: "Status" },
      { key: "item", label: "Item" },
      { key: "location", label: "Location" },
      { key: "expires_on", label: "Expires", kind: "date" },
      { key: "days_left", label: "Days left", kind: "number" },
      { key: "qty", label: "Quantity", kind: "number" },
      { key: "unit", label: "Unit" },
      { key: "received_on", label: "Received", kind: "date" },
      { key: "opened_on", label: "Opened", kind: "date" },
    ],
    rows: await expiryRows(ctx),
  }
}

const ADJUSTMENT_TYPES = ["waste", "spoilage", "spill", "breakage", "loss", "retirement", "supplier_return", "count_adjustment", "correction"]

function movementLabel(type: string) {
  if (type in DECREASE_LABELS) return DECREASE_LABELS[type as keyof typeof DECREASE_LABELS]
  return type.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase())
}

async function adjustmentsReport(ctx: Ctx): Promise<ReportResult> {
  let q = ctx.supabase
    .from("stock_movements")
    .select("product_id, location_id, condition, qty_base, movement_type, reason, notes, unit_cost, occurred_at, user_email")
    .in("movement_type", ADJUSTMENT_TYPES)
    .gte("occurred_at", sinceIso(ctx.rangeDays))
    .order("occurred_at", { ascending: false })
    .limit(5000)
  if (ctx.locationId) q = q.eq("location_id", ctx.locationId)
  const [moves, products, names] = await Promise.all([q, loadProducts(ctx.supabase), loadNames(ctx.supabase)])
  let totalCost = 0
  const rows = (check(moves) as { product_id: string; location_id: number; condition: StockCondition; qty_base: number; movement_type: string; reason: string | null; notes: string | null; unit_cost: number | null; occurred_at: string; user_email: string | null }[]).map((m) => {
    const p = products.get(m.product_id)
    const cost = m.unit_cost === null ? null : round(Number(m.qty_base) * Number(m.unit_cost))
    if (cost !== null) totalCost += cost
    return {
      date: m.occurred_at,
      type: movementLabel(m.movement_type),
      item: p?.label ?? "Unknown item",
      location: names.location.get(m.location_id) ?? "",
      condition: CONDITION_LABELS[m.condition] ?? m.condition,
      qty: qtyIn(p, Number(m.qty_base)),
      unit: p?.baseUnit ?? "",
      cost,
      reason: [m.reason, m.notes].filter(Boolean).join(" · ") || null,
      by: m.user_email,
    }
  })
  return {
    columns: [
      { key: "date", label: "When", kind: "date" },
      { key: "type", label: "Type" },
      { key: "item", label: "Item" },
      { key: "location", label: "Location" },
      { key: "condition", label: "Condition" },
      { key: "qty", label: "Change", kind: "number" },
      { key: "unit", label: "Unit" },
      { key: "cost", label: "Cost", kind: "money" },
      { key: "reason", label: "Reason" },
      { key: "by", label: "By" },
    ],
    rows,
    summary: [
      { label: "Entries", value: String(rows.length) },
      { label: "Known cost", value: totalCost.toLocaleString("en-US", { style: "currency", currency: "USD" }) },
    ],
  }
}

async function discrepanciesReport(ctx: Ctx): Promise<ReportResult> {
  let q = ctx.supabase
    .from("inventory_counts")
    .select("id, location_id, count_date, submitted_by_email, inventory_count_lines(product_id, qty_base, expected_qty, flag)")
    .eq("status", "submitted")
    .gte("submitted_at", sinceIso(ctx.rangeDays))
    .order("count_date", { ascending: false })
  if (ctx.locationId) q = q.eq("location_id", ctx.locationId)
  const [counts, products, names] = await Promise.all([q, loadProducts(ctx.supabase), loadNames(ctx.supabase)])
  const rows = []
  for (const c of check(counts) as { id: string; location_id: number; count_date: string; submitted_by_email: string | null; inventory_count_lines: { product_id: string; qty_base: number | null; expected_qty: number | null; flag: string | null }[] }[]) {
    for (const l of c.inventory_count_lines) {
      const counted = n(l.qty_base)
      const expected = n(l.expected_qty)
      if (counted === null || expected === null || Math.abs(counted - expected) < 0.0001) continue
      const p = products.get(l.product_id)
      rows.push({
        date: c.count_date,
        location: names.location.get(c.location_id) ?? "",
        item: p?.label ?? "Unknown item",
        expected: qtyIn(p, expected),
        counted: qtyIn(p, counted),
        difference: qtyIn(p, counted - expected),
        pct: expected === 0 ? null : round(((counted - expected) / expected) * 100, 1),
        unit: p?.baseUnit ?? "",
        flag: l.flag,
        by: c.submitted_by_email,
      })
    }
  }
  return {
    columns: [
      { key: "date", label: "Count date", kind: "date" },
      { key: "location", label: "Location" },
      { key: "item", label: "Item" },
      { key: "expected", label: "Expected", kind: "number" },
      { key: "counted", label: "Counted", kind: "number" },
      { key: "difference", label: "Difference", kind: "number" },
      { key: "pct", label: "Diff %", kind: "percent" },
      { key: "unit", label: "Unit" },
      { key: "flag", label: "Flag" },
      { key: "by", label: "Submitted by" },
    ],
    rows,
  }
}

export async function overdueRoutineRows(ctx: Ctx) {
  const today = todayIso()
  const [runs, names] = await Promise.all([
    ctx.supabase
      .from("routine_runs")
      .select("due_on, count_id, count_routines!inner(name, location_id, frequency, is_active, grace_days)")
      .is("completed_at", null)
      .is("skipped_at", null)
      .lt("due_on", today)
      .order("due_on"),
    loadNames(ctx.supabase),
  ])
  return (check(runs) as unknown as { due_on: string; count_id: string | null; count_routines: { name: string; location_id: number; frequency: string; is_active: boolean; grace_days: number } }[])
    .filter(
      (r) =>
        r.count_routines.is_active &&
        isRunOverdue(r.due_on, r.count_routines.grace_days, today) &&
        (!ctx.locationId || r.count_routines.location_id === ctx.locationId),
    )
    .map((r) => ({
      routine: r.count_routines.name,
      location: names.location.get(r.count_routines.location_id) ?? "",
      frequency: r.count_routines.frequency,
      due_on: r.due_on,
      days_overdue: Math.round((Date.parse(today) - Date.parse(r.due_on)) / 86_400_000),
      started: r.count_id ? "Yes" : "No",
    }))
}

async function overdueReport(ctx: Ctx): Promise<ReportResult> {
  return {
    columns: [
      { key: "routine", label: "Routine" },
      { key: "location", label: "Location" },
      { key: "frequency", label: "Frequency" },
      { key: "due_on", label: "Due", kind: "date" },
      { key: "days_overdue", label: "Days overdue", kind: "number" },
      { key: "started", label: "Started" },
    ],
    rows: await overdueRoutineRows(ctx),
  }
}

async function valuationReport(ctx: Ctx): Promise<ReportResult> {
  const [products, names, balances, costs] = await Promise.all([
    loadProducts(ctx.supabase),
    loadNames(ctx.supabase),
    loadBalances(ctx),
    ctx.supabase.from("item_cost_per_base").select("product_id, cost_per_base, source, cost_date"),
  ])
  const costBy = new Map((check(costs) as { product_id: string; cost_per_base: number; source: string; cost_date: string }[]).map((c) => [c.product_id, c]))
  const usable = sumBy(balances, (b) => `${b.product_id}:${b.location_id}`, (b) => b.condition === "usable")
  const totals = { consumable: 0, reusable: 0 }
  let unpriced = 0
  const rows = [...usable.entries()]
    .filter(([, q]) => q > 0)
    .map(([key, qty]) => {
      const [productId, loc] = key.split(":")
      const p = products.get(productId)
      const c = costBy.get(productId)
      const cost = c ? Number(c.cost_per_base) : null
      const value = cost === null ? null : round(qty * cost)
      const kind = p?.kind === "reusable" ? "reusable" : "consumable"
      if (value === null) unpriced++
      else totals[kind] += value
      return {
        kind: kind === "reusable" ? "Reusable" : "Consumable",
        item: p?.label ?? "Unknown item",
        category: p?.category ?? "",
        location: names.location.get(Number(loc)) ?? "",
        qty: qtyIn(p, qty),
        unit: p?.baseUnit ?? "",
        unit_cost: round(cost === null ? null : cost * (p?.perUnit ?? 1), 4),
        value,
        cost_source: c ? `${c.source === "receipt" ? "Receipt" : "Invoice"} ${c.cost_date.slice(0, 10)}` : "No cost on file",
      }
    })
    .sort((a, b) => a.kind.localeCompare(b.kind) || (b.value ?? -1) - (a.value ?? -1))
  const money = (v: number) => v.toLocaleString("en-US", { style: "currency", currency: "USD" })
  return {
    columns: [
      { key: "kind", label: "Kind" },
      { key: "item", label: "Item" },
      { key: "category", label: "Category" },
      { key: "location", label: "Location" },
      { key: "qty", label: "Usable", kind: "number" },
      { key: "unit", label: "Unit" },
      { key: "unit_cost", label: "Cost per unit", kind: "money" },
      { key: "value", label: "Value", kind: "money" },
      { key: "cost_source", label: "Cost from" },
    ],
    rows,
    summary: [
      { label: "Consumable", value: money(totals.consumable) },
      { label: "Reusable", value: money(totals.reusable) },
      { label: "Total", value: money(totals.consumable + totals.reusable) },
      { label: "Items without a cost", value: String(unpriced) },
    ],
  }
}

async function pricesReport(ctx: Ctx): Promise<ReportResult> {
  const since = new Date(Date.now() - ctx.rangeDays * 86_400_000).toISOString().slice(0, 10)
  const [history, products, names] = await Promise.all([
    ctx.supabase
      .from("product_price_history")
      .select("product_id, vendor_id, invoice_date, unit, quantity, unit_price, net_unit_price, created_at")
      .order("invoice_date", { ascending: true })
      .order("created_at", { ascending: true })
      .limit(10000),
    loadProducts(ctx.supabase),
    loadNames(ctx.supabase),
  ])
  const last = new Map<string, number>()
  const rows = []
  for (const h of check(history) as { product_id: string; vendor_id: string | null; invoice_date: string; unit: string | null; quantity: number | null; unit_price: number | null; net_unit_price: number | null }[]) {
    const price = n(h.net_unit_price ?? h.unit_price)
    if (price === null) continue
    const key = `${h.product_id}:${h.vendor_id}:${h.unit}`
    const prev = last.get(key) ?? null
    last.set(key, price)
    if (h.invoice_date < since) continue
    rows.push({
      date: h.invoice_date,
      item: products.get(h.product_id)?.label ?? "Unknown item",
      vendor: (h.vendor_id && names.vendor.get(h.vendor_id)) || "",
      unit: h.unit ?? "",
      qty: n(h.quantity),
      price: round(price, 4),
      previous: round(prev, 4),
      change: prev ? round(((price - prev) / prev) * 100, 1) : null,
    })
  }
  rows.reverse()
  return {
    columns: [
      { key: "date", label: "Invoice date", kind: "date" },
      { key: "item", label: "Item" },
      { key: "vendor", label: "Supplier" },
      { key: "unit", label: "Unit" },
      { key: "qty", label: "Qty", kind: "number" },
      { key: "price", label: "Net price", kind: "money" },
      { key: "previous", label: "Previous", kind: "money" },
      { key: "change", label: "Change %", kind: "percent" },
    ],
    rows,
    summary: [{ label: "Price increases", value: String(rows.filter((r) => (r.change ?? 0) > 0).length) }],
  }
}

export async function invoiceFollowUpRows(supabase: SupabaseClient) {
  const today = todayIso()
  const [invoices, flags, links, names] = await Promise.all([
    supabase
      .from("invoices")
      .select("id, invoice_number, vendor_id, status, invoice_date, due_date, total, amount_paid, payment_status, no_po_note")
      .is("voided_at", null)
      .neq("status", "failed")
      .order("invoice_date", { ascending: false })
      .limit(2000),
    supabase.from("invoice_flags").select("invoice_id").eq("status", "open"),
    supabase.from("invoice_purchase_orders").select("invoice_id"),
    loadNames(supabase),
  ])
  const openFlags = new Map<string, number>()
  for (const f of check(flags) as { invoice_id: string }[]) openFlags.set(f.invoice_id, (openFlags.get(f.invoice_id) ?? 0) + 1)
  const linked = new Set((check(links) as { invoice_id: string }[]).map((l) => l.invoice_id))
  const rows = []
  for (const i of check(invoices) as { id: string; invoice_number: string | null; vendor_id: string | null; status: string; invoice_date: string | null; due_date: string | null; total: number | null; amount_paid: number | null; payment_status: string; no_po_note: string | null }[]) {
    const unpaid = i.payment_status !== "paid"
    const overdueDays = unpaid && i.due_date && i.due_date < today ? Math.round((Date.parse(today) - Date.parse(i.due_date)) / 86_400_000) : null
    const flagCount = openFlags.get(i.id) ?? 0
    const noPo = !linked.has(i.id)
    const issues = [
      overdueDays !== null ? `Overdue ${overdueDays}d` : unpaid ? "Unpaid" : null,
      flagCount ? `${flagCount} open flag${flagCount === 1 ? "" : "s"}` : null,
      i.status === "disputed" ? "Disputed" : null,
      noPo ? (i.no_po_note ? "No PO (explained)" : "No PO") : null,
    ].filter(Boolean)
    if (!issues.length || (issues.length === 1 && noPo && i.no_po_note)) continue
    const total = n(i.total)
    const paid = n(i.amount_paid) ?? 0
    rows.push({
      id: i.id,
      invoice: i.invoice_number ?? "(no number)",
      vendor: (i.vendor_id && names.vendor.get(i.vendor_id)) || "",
      invoice_date: i.invoice_date,
      due_date: i.due_date,
      total,
      balance: total === null ? null : round(total - paid),
      review: i.status.replace(/_/g, " "),
      payment: i.payment_status.replace(/_/g, " "),
      issues: issues.join("; "),
      overdueDays,
      flagCount,
    })
  }
  return rows.sort((a, b) => (b.overdueDays ?? -1) - (a.overdueDays ?? -1) || b.flagCount - a.flagCount)
}

async function invoicesReport(ctx: Ctx): Promise<ReportResult> {
  const rows = await invoiceFollowUpRows(ctx.supabase)
  const owed = rows.reduce((s, r) => s + (r.payment !== "paid" ? r.balance ?? 0 : 0), 0)
  return {
    columns: [
      { key: "invoice", label: "Invoice" },
      { key: "vendor", label: "Supplier" },
      { key: "invoice_date", label: "Date", kind: "date" },
      { key: "due_date", label: "Due", kind: "date" },
      { key: "total", label: "Total", kind: "money" },
      { key: "balance", label: "Balance", kind: "money" },
      { key: "review", label: "Review" },
      { key: "payment", label: "Payment" },
      { key: "issues", label: "Needs attention" },
    ],
    rows: rows.map(({ overdueDays: _o, flagCount: _f, ...r }) => r),
    summary: [
      { label: "Invoices", value: String(rows.length) },
      { label: "Balance owed", value: owed.toLocaleString("en-US", { style: "currency", currency: "USD" }) },
    ],
  }
}

const LOADERS: Record<ReportKey, (ctx: Ctx) => Promise<ReportResult>> = {
  stock: stockReport,
  low: lowReport,
  outstanding: outstandingReport,
  expiry: expiryReport,
  adjustments: adjustmentsReport,
  discrepancies: discrepanciesReport,
  overdue: overdueReport,
  valuation: valuationReport,
  prices: pricesReport,
  invoices: invoicesReport,
}

export function loadReport(key: ReportKey, ctx: Ctx) {
  return LOADERS[key](ctx)
}
