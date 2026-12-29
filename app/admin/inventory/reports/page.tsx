import Link from "next/link"
import { redirect } from "next/navigation"
import { requireAdmin } from "@/lib/admin/guard"
import { FINANCE_VIEW, INVENTORY_VIEW } from "@/lib/admin/permissions"
import { AdminShell } from "@/components/admin/admin-shell"
import { InventoryHeader } from "@/components/admin/inventory/inventory-subnav"
import { ReportTable } from "@/components/admin/inventory/report-table"
import { loadReport, parseRange, RANGES, REPORT_GROUPS, visibleReports, type ReportResult } from "@/lib/inventory/reports"
import { cn } from "@/lib/utils"

export const metadata = {
  title: "Reports | Admin",
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

type Search = { r?: string; loc?: string; days?: string }

function href(base: Search, patch: Search) {
  const params = new URLSearchParams()
  for (const [k, v] of Object.entries({ ...base, ...patch })) if (v) params.set(k, v)
  return `/admin/inventory/reports?${params}`
}

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const { email, supabase, permissions } = await requireAdmin([...INVENTORY_VIEW, ...FINANCE_VIEW])
  const sp = await searchParams
  const reports = visibleReports(permissions)
  const report = reports.find((r) => r.key === sp.r) ?? reports[0]
  if (!report) redirect("/admin/inventory")

  const { data: locationData } = await supabase.from("locations").select("id, name").eq("is_active", true).order("sort_order")
  const locations = (locationData ?? []) as { id: number; name: string }[]
  const locationId = locations.find((l) => String(l.id) === sp.loc)?.id ?? null
  const rangeDays = parseRange(sp.days)
  const current: Search = { r: report.key, loc: locationId ? String(locationId) : undefined, days: report.ranged ? String(rangeDays) : undefined }
  const scoped = report.key !== "invoices" && report.key !== "prices"

  let result: ReportResult | null = null
  let error: string | null = null
  try {
    result = await loadReport(report.key, { supabase, locationId: scoped ? locationId : null, rangeDays })
  } catch (e) {
    error = e instanceof Error ? e.message : "Unknown error"
  }

  const locationSlug = scoped && locationId ? `-${locations.find((l) => l.id === locationId)?.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}` : ""
  const filename = `${report.key}${locationSlug}${report.ranged ? `-${rangeDays}d` : ""}-${new Date().toISOString().slice(0, 10)}.csv`

  return (
    <AdminShell email={email}>
      <InventoryHeader title="Reports" description="Pick a report, narrow it down, and download it as a CSV for spreadsheets or your accountant." />

      <div className="flex flex-col gap-6 lg:flex-row">
        <nav aria-label="Reports" className="flex gap-6 overflow-x-auto pb-1 lg:w-56 lg:shrink-0 lg:flex-col lg:gap-5 lg:overflow-visible lg:pb-0">
          {REPORT_GROUPS.map((group) => {
            const groupReports = reports.filter((r) => r.group === group)
            if (groupReports.length === 0) return null
            const headingId = `report-group-${group.toLowerCase()}`
            return (
              <div key={group} className="flex shrink-0 flex-col gap-1.5">
                <h2 id={headingId} className="px-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {group}
                </h2>
                <ul aria-labelledby={headingId} className="flex gap-1 lg:flex-col">
                  {groupReports.map((r) => {
                    const active = r.key === report.key
                    return (
                      <li key={r.key} className="shrink-0">
                        <Link
                          href={href({ loc: current.loc }, { r: r.key })}
                          aria-current={active ? "page" : undefined}
                          className={cn(
                            "block whitespace-nowrap rounded-md px-3 py-2 text-sm transition-colors",
                            active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
                          )}
                        >
                          {r.label}
                        </Link>
                      </li>
                    )
                  })}
                </ul>
              </div>
            )
          })}
        </nav>

        <div className="flex min-w-0 flex-1 flex-col gap-4">
          <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
            <div>
              <h2 className="text-lg font-semibold text-foreground">{report.label}</h2>
              <p className="text-sm leading-relaxed text-muted-foreground">{report.description}</p>
            </div>
            <div className="flex flex-wrap items-center gap-4">
              {scoped && locations.length > 1 ? (
                <FilterGroup
                  label="Location"
                  options={[{ label: "All", value: undefined }, ...locations.map((l) => ({ label: l.name, value: String(l.id) }))]}
                  selected={current.loc}
                  makeHref={(v) => href(current, { loc: v ?? "" })}
                />
              ) : null}
              {report.ranged ? (
                <FilterGroup
                  label="Period"
                  options={RANGES.map((d) => ({ label: d === 365 ? "1 year" : `${d} days`, value: String(d) }))}
                  selected={current.days}
                  makeHref={(v) => href(current, { days: v })}
                />
              ) : null}
            </div>
          </div>

          {error || !result ? (
            <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
              Could not load this report: {error}
            </p>
          ) : (
            <ReportTable key={filename} title={report.label} filename={filename} columns={result.columns} rows={result.rows} summary={result.summary} />
          )}
        </div>
      </div>
    </AdminShell>
  )
}

function FilterGroup({
  label,
  options,
  selected,
  makeHref,
}: {
  label: string
  options: { label: string; value: string | undefined }[]
  selected: string | undefined
  makeHref: (value: string | undefined) => string
}) {
  return (
    <div role="group" aria-label={label} className="flex items-center gap-2">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <div className="flex rounded-md border border-border p-0.5">
        {options.map((o) => {
          const active = o.value === selected
          return (
            <Link
              key={o.label}
              href={makeHref(o.value)}
              aria-current={active ? "true" : undefined}
              className={cn(
                "rounded px-2.5 py-1 text-xs transition-colors",
                active ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {o.label}
            </Link>
          )
        })}
      </div>
    </div>
  )
}
