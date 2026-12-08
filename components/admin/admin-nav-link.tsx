"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { cn } from "@/lib/utils"
import { ADMIN_WORKFLOWS, SETTINGS_NAV, isPathActive, workflowForPath } from "@/lib/admin/workflows"

const TOP_ITEMS = [
  ...ADMIN_WORKFLOWS.map((w) => ({
    href: w.home,
    label: w.label,
    icon: w.icon,
    isActive: (pathname: string) => workflowForPath(pathname)?.id === w.id,
  })),
  {
    ...SETTINGS_NAV,
    isActive: (pathname: string) => isPathActive(pathname, SETTINGS_NAV.href),
  },
]

/** Top menu: one entry per workflow, plus Settings. */
export function AdminTopNav() {
  const pathname = usePathname()
  return (
    <nav aria-label="Admin workflows" className="flex items-center gap-1">
      {TOP_ITEMS.map(({ href, label, icon: Icon, isActive }) => {
        const active = isActive(pathname)
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "true" : undefined}
            title={label}
            className={cn(
              "flex items-center gap-1.5 rounded-md px-3 py-2 text-sm font-medium transition-colors",
              active
                ? "bg-secondary text-secondary-foreground"
                : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground",
            )}
          >
            <Icon className="h-4 w-4" aria-hidden="true" />
            <span className="sr-only md:not-sr-only">{label}</span>
          </Link>
        )
      })}
    </nav>
  )
}

/** Sub-menu listing the pages of whichever workflow the current page belongs to. */
export function WorkflowSubnav() {
  const pathname = usePathname()
  const workflow = workflowForPath(pathname)
  if (!workflow) return null

  return (
    <nav aria-label={`${workflow.label} pages`} className="border-t border-border">
      <ul className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-4">
        {workflow.pages.map((page) => {
          const active = isPathActive(pathname, page.href, page.exact)
          return (
            <li key={page.href}>
              <Link
                href={page.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "-mb-px inline-flex whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium transition-colors",
                  active
                    ? "border-primary text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                {page.label}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
