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
      { href: "/admin/inventory/locations", label: "Locations" },
    ],
  },
]

export const SETTINGS_NAV = { href: "/admin/settings", label: "Settings", icon: Settings }

export function isPathActive(pathname: string, href: string, exact = false) {
  return exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`)
}

export function workflowForPath(pathname: string): AdminWorkflow | undefined {
  return ADMIN_WORKFLOWS.find((w) => w.pages.some((p) => isPathActive(pathname, p.href)))
}
