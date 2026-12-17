import Link from "next/link"
import type { SupabaseClient } from "@supabase/supabase-js"
import { AlertTriangle, CalendarClock, PackageX, Receipt, Truck } from "lucide-react"
import { hasAny, type Permission } from "@/lib/admin/permissions"
import { expiryRows, invoiceFollowUpRows, lowStockRows, overdueRoutineRows } from "@/lib/inventory/reports"

type Alert = { key: string; label: string; detail: string; href: string; tone: "urgent" | "warn"; icon: typeof AlertTriangle }

async function safe<T>(p: Promise<T>, fallback: T) {
  try {
    return await p
  } catch {
    return fallback
  }
}

export async function InventoryAlerts({ supabase, permissions }: { supabase: SupabaseClient; permissions: readonly Permission[] }) {
  const ctx = { supabase, locationId: null, rangeDays: 90 as const }
  const canOrders = hasAny(permissions, "orders.manage")

  const [low, expiry, overdue, invoices, incoming] = await Promise.all([
    safe(lowStockRows(ctx), []),
    safe(expiryRows(ctx), []),
    safe(overdueRoutineRows(ctx), []),
    canOrders ? safe(invoiceFollowUpRows(supabase), []) : Promise.resolve([]),
    canOrders
      ? safe(
          Promise.resolve(supabase.from("po_line_status").select("purchase_order_id").eq("status", "ordered").gt("outstanding_base", 0)).then(
            (r) => new Set(((r.data ?? []) as { purchase_order_id: string }[]).map((l) => l.purchase_order_id)).size,
          ),
          0,
        )
      : Promise.resolve(0),
  ])

  const out = low.filter((r) => r.status === "Out").length
  const lowOnly = low.length - out
  const expired = expiry.filter((r) => r.days_left < 0).length
  const overdueInvoices = invoices.filter((r) => r.overdueDays !== null).length
  const flagged = invoices.filter((r) => r.flagCount > 0).length

  const alerts: Alert[] = []
  if (low.length)
    alerts.push({
      key: "low",
      label: out ? `${out} out of stock` : `${lowOnly} running low`,
      detail: out && lowOnly ? `${lowOnly} more running low` : "Below the low-stock threshold",
      href: "/admin/inventory/reports?r=low",
      tone: out ? "urgent" : "warn",
      icon: PackageX,
    })
  if (expiry.length)
    alerts.push({
      key: "expiry",
      label: expired ? `${expired} lot${expired === 1 ? "" : "s"} expired` : `${expiry.length} expiring soon`,
      detail: expired && expiry.length > expired ? `${expiry.length - expired} more expiring soon` : "Use first or discard",
      href: "/admin/inventory/reports?r=expiry",
      tone: expired ? "urgent" : "warn",
      icon: AlertTriangle,
    })
  if (overdue.length)
    alerts.push({
      key: "overdue",
      label: `${overdue.length} count${overdue.length === 1 ? "" : "s"} overdue`,
      detail: overdue[0].routine + (overdue.length > 1 ? ` and ${overdue.length - 1} more` : ""),
      href: "/admin/inventory/reports?r=overdue",
      tone: "warn",
      icon: CalendarClock,
    })
  if (overdueInvoices || flagged)
    alerts.push({
      key: "invoices",
      label: overdueInvoices ? `${overdueInvoices} invoice${overdueInvoices === 1 ? "" : "s"} past due` : `${flagged} invoice${flagged === 1 ? "" : "s"} flagged`,
      detail: overdueInvoices && flagged ? `${flagged} with open flags` : overdueInvoices ? "Unpaid after the due date" : "Resolve before approving",
      href: "/admin/inventory/reports?r=invoices",
      tone: overdueInvoices ? "urgent" : "warn",
      icon: Receipt,
    })
  if (incoming)
    alerts.push({
      key: "incoming",
      label: `${incoming} order${incoming === 1 ? "" : "s"} incoming`,
      detail: "Ordered and waiting to be received",
      href: "/admin/inventory/reports?r=outstanding",
      tone: "warn",
      icon: Truck,
    })

  if (!alerts.length) return null

  return (
    <section aria-labelledby="alerts-heading" className="mb-8">
      <h2 id="alerts-heading" className="sr-only">
        Needs attention
      </h2>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {alerts.map((a) => {
          const Icon = a.icon
          return (
            <li key={a.key}>
              <Link
                href={a.href}
                className="flex h-full items-start gap-3 rounded-lg border border-border bg-card p-4 transition-colors hover:bg-muted"
              >
                <Icon
                  className={a.tone === "urgent" ? "mt-0.5 h-5 w-5 shrink-0 text-destructive" : "mt-0.5 h-5 w-5 shrink-0 text-muted-foreground"}
                  aria-hidden="true"
                />
                <span className="flex flex-col">
                  <span className="font-medium text-card-foreground">{a.label}</span>
                  <span className="text-sm text-muted-foreground">{a.detail}</span>
                </span>
              </Link>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
