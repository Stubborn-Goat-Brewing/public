import type { LucideIcon } from "lucide-react"
import { BarChart3, CalendarDays, CalendarRange, ClipboardList, Receipt, Settings, Truck } from "lucide-react"
import { COUNTS_VIEW, FINANCE_VIEW, INVENTORY_VIEW, hasAny, type Permission } from "@/lib/admin/permissions"

export interface WorkflowPage {
  href: string
  label: string
  /** Only highlight on an exact match (for a workflow's home page whose URL prefixes its siblings). */
  exact?: boolean
  /** The user needs at least one of these. Omit for pages every staff member can open. */
  permission?: Permission[]
}

export interface AdminWorkflow {
  id: string
  label: string
  description: string
  icon: LucideIcon
  home: string
  permission?: Permission[]
  pages: WorkflowPage[]
}

/**
 * The admin area is organized by workflow. Each workflow gets a top-menu entry,
 * a card on the /admin landing page, and a sub-menu listing its pages.
 * Add new admin pages here under the workflow they belong to, with the
 * permission the page's `requireAdmin()` call checks.
 */
export const ADMIN_WORKFLOWS: AdminWorkflow[] = [
  {
    id: "calendar",
    label: "Operations Calendar",
    description: "See events, checklists, vendor service visits, and closed days for every location in one calendar.",
    icon: CalendarRange,
    home: "/admin/calendar",
    pages: [{ href: "/admin/calendar", label: "Calendar" }],
  },
  {
    id: "events",
    label: "Manage Events",
    description: "Schedule and publish what's happening at the taproom, plus the artists and event types behind it.",
    icon: CalendarDays,
    home: "/admin/events",
    permission: ["events.manage"],
    pages: [
      { href: "/admin/events", label: "Events", permission: ["events.manage"] },
      { href: "/admin/artists", label: "Artists", permission: ["events.manage"] },
      { href: "/admin/event-types", label: "Event Types", permission: ["events.manage"] },
    ],
  },
  {
    id: "inventory",
    label: "Manage Inventory",
    description: "Run weekly bar counts and checklists, track stock levels, and keep the product list up to date.",
    icon: ClipboardList,
    home: "/admin/inventory",
    permission: INVENTORY_VIEW,
    pages: [
      { href: "/admin/inventory", label: "Overview", exact: true, permission: INVENTORY_VIEW },
      { href: "/admin/inventory/stock", label: "Stock", permission: INVENTORY_VIEW },
      { href: "/admin/inventory/counts", label: "Counts", permission: COUNTS_VIEW },
      { href: "/admin/inventory/checklists", label: "Checklists", permission: COUNTS_VIEW },
      { href: "/admin/inventory/products", label: "Products", permission: ["inventory.manage"] },
      { href: "/admin/inventory/setup", label: "Setup", permission: ["inventory.manage"] },
    ],
  },
  {
    id: "ordering",
    label: "Manage Ordering",
    description: "Build purchase orders for each vendor, receive deliveries, and manage vendors.",
    icon: Truck,
    home: "/admin/inventory/orders",
    permission: ["orders.manage", "inventory.manage"],
    pages: [
      { href: "/admin/inventory/orders", label: "Orders", permission: ["orders.manage"] },
      { href: "/admin/inventory/vendors", label: "Vendors", permission: ["inventory.manage"] },
    ],
  },
  {
    id: "finance",
    label: "Finance",
    description: "Check supplier invoices against orders and deliveries, approve them, and record payments.",
    icon: Receipt,
    home: "/admin/inventory/invoices",
    permission: FINANCE_VIEW,
    pages: [{ href: "/admin/inventory/invoices", label: "Invoices", permission: FINANCE_VIEW }],
  },
  {
    id: "reports",
    label: "Reports",
    description: "Stock, counts, ordering, and invoice reports in one place, with CSV downloads for spreadsheets or your accountant.",
    icon: BarChart3,
    home: "/admin/inventory/reports",
    permission: [...INVENTORY_VIEW, ...FINANCE_VIEW],
    pages: [{ href: "/admin/inventory/reports", label: "All reports", permission: [...INVENTORY_VIEW, ...FINANCE_VIEW] }],
  },
]

/** Global configuration shared by every workflow. Not shown as a landing-page card. */
export const SETTINGS_SECTION: AdminWorkflow = {
  id: "settings",
  label: "Settings",
  description: "Your account and configuration shared across the admin area.",
  icon: Settings,
  home: "/admin/settings",
  pages: [
    { href: "/admin/settings", label: "Account", exact: true },
    { href: "/admin/settings/users", label: "Users", permission: ["users.manage"] },
    { href: "/admin/settings/roles", label: "Roles", permission: ["users.manage"] },
    { href: "/admin/settings/company", label: "Company", permission: ["settings.manage"] },
    { href: "/admin/settings/hours", label: "Hours & Closures", permission: ["hours.manage"] },
    { href: "/admin/settings/history", label: "Change History", permission: ["audit.view"] },
  ],
}

export const SETTINGS_NAV = { href: SETTINGS_SECTION.home, label: SETTINGS_SECTION.label, icon: Settings }

export function isPathActive(pathname: string, href: string, exact = false) {
  return exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`)
}

export function canSee(item: { permission?: Permission[] }, held: readonly Permission[]) {
  return !item.permission || hasAny(held, item.permission)
}

/** Workflows and pages the user may open, with each workflow's home pointed at its first visible page. */
export function visibleWorkflows(held: readonly Permission[]): AdminWorkflow[] {
  return ADMIN_WORKFLOWS.filter((w) => canSee(w, held))
    .map((w) => {
      const pages = w.pages.filter((p) => canSee(p, held))
      const home = pages.some((p) => p.href === w.home) ? w.home : (pages[0]?.href ?? w.home)
      return { ...w, home, pages }
    })
    .filter((w) => w.pages.length > 0)
}

export function visibleSettings(held: readonly Permission[]): AdminWorkflow {
  return { ...SETTINGS_SECTION, pages: SETTINGS_SECTION.pages.filter((p) => canSee(p, held)) }
}

/**
 * The workflow (or Settings) whose sub-menu applies to the current page.
 * Picks the most specific matching page, because Ordering pages live under
 * `/admin/inventory/...` and would otherwise match Inventory's Overview prefix.
 */
export function workflowForPath(pathname: string, workflows: AdminWorkflow[]): AdminWorkflow | undefined {
  let best: { workflow: AdminWorkflow; length: number } | undefined
  for (const workflow of workflows) {
    for (const page of workflow.pages) {
      if (isPathActive(pathname, page.href) && page.href.length > (best?.length ?? -1)) {
        best = { workflow, length: page.href.length }
      }
    }
  }
  return best?.workflow
}
