"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { cn } from "@/lib/utils"
import type { Permission } from "@/lib/admin/permissions"
import { SETTINGS_NAV, isPathActive, visibleSettings, visibleWorkflows, workflowForPath } from "@/lib/admin/workflows"

/** Top menu: one entry per workflow the user can access, plus Settings. */
export function AdminTopNav({ permissions }: { permissions: Permission[] }) {
  const pathname = usePathname()
  const workflows = visibleWorkflows(permissions)
  const items = [
    ...workflows.map((w) => ({
      href: w.home,
      label: w.label,
      icon: w.icon,
      active: workflowForPath(pathname, workflows)?.id === w.id,
    })),
    { ...SETTINGS_NAV, active: isPathActive(pathname, SETTINGS_NAV.href) },
  ]

  return (
    <nav aria-label="Admin workflows" className="flex items-center gap-1">
      {items.map(({ href, label, icon: Icon, active }) => (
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
      ))}
    </nav>
  )
}

/** Sub-menu listing the pages of whichever workflow the current page belongs to. */
export function WorkflowSubnav({ permissions }: { permissions: Permission[] }) {
  const pathname = usePathname()
  const workflow = workflowForPath(pathname, [...visibleWorkflows(permissions), visibleSettings(permissions)])
  if (!workflow || workflow.pages.length < 2) return null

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
