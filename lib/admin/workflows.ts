import type { LucideIcon } from "lucide-react"
import { CalendarDays, ClipboardList, Settings } from "lucide-react"

export interface WorkflowPage {
  href: string
  label: string
  /** Only highlight on an exact match (for a workflow's home page whose URL prefixes its siblings). */
  exact?: boolean
}

export interface AdminWorkflow {
  id: string
  label: string
  description: string
  icon: LucideIcon
  home: string
  pages: WorkflowPage[]
}

/**
 * The admin area is organized by workflow. Each workflow gets a top-menu entry,
 * a card on the /admin landing page, and a sub-menu listing its pages.
 * Add new admin pages here under the workflow they belong to.
 */
export const ADMIN_WORKFLOWS: AdminWorkflow[] = [
  {
    id: "events",
    label: "Manage Events",
    description: "Schedule and publish what's happening at the taproom, plus the artists and event types behind it.",
    icon: CalendarDays,
    home: "/admin/events",
    pages: [
      { href: "/admin/events", label: "Events" },
      { href: "/admin/artists", label: "Artists" },
      { href: "/admin/event-types", label: "Event Types" },
    ],
  },
  {
    id: "inventory",
    label: "Manage Inventory / Ordering",
    description: "Run weekly bar counts, build order sheets, and keep products and vendors up to date.",
    icon: ClipboardList,
    home: "/admin/inventory",
    pages: [
      { href: "/admin/inventory", label: "Overview", exact: true },
      { href: "/admin/inventory/counts", label: "Counts" },
      { href: "/admin/inventory/orders", label: "Orders" },
      { href: "/admin/inventory/products", label: "Products" },
      { href: "/admin/inventory/vendors", label: "Vendors" },
    ],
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
    { href: "/admin/settings/locations", label: "Locations" },
  ],
}

export const SETTINGS_NAV = { href: SETTINGS_SECTION.home, label: SETTINGS_SECTION.label, icon: Settings }

export function isPathActive(pathname: string, href: string, exact = false) {
  return exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`)
}

/** The workflow (or Settings) whose sub-menu applies to the current page. */
export function workflowForPath(pathname: string): AdminWorkflow | undefined {
  return [...ADMIN_WORKFLOWS, SETTINGS_SECTION].find((w) => w.pages.some((p) => isPathActive(pathname, p.href)))
}
