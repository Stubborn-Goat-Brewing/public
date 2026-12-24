import type { Metadata } from "next"
import Link from "next/link"
import { requireAdmin } from "@/lib/admin/guard"
import { loadStaffNames } from "@/lib/admin/staff-names"
import { AdminShell } from "@/components/admin/admin-shell"
import { formatDateTime } from "@/lib/inventory/format"
import { cn } from "@/lib/utils"

export const metadata: Metadata = {
  title: "Change History | Admin",
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

const PAGE_SIZE = 100

const AREAS: Record<string, { label: string; tables: string[] }> = {
  events: {
    label: "Events",
    tables: ["events", "event_artists", "event_occurrence_overrides", "artists", "artist_genres", "event_types", "genres"],
  },
  inventory: {
    label: "Inventory",
    tables: ["products", "bar_products", "product_locations", "bar_product_locations", "vendors", "vendor_contacts", "vendor_ordering_credentials", "inventory_counts", "inventory_count_lines"],
  },
  orders: { label: "Orders", tables: ["purchase_orders", "purchase_order_lines"] },
  settings: { label: "Users & settings", tables: ["admin_users", "admin_user_roles", "people", "person_roles", "person_locations", "staff_roles", "staff_role_permissions", "organizations", "locations"],
  },
}

const TABLE_LABELS: Record<string, string> = {
  events: "Event",
  event_artists: "Event lineup",
  event_occurrence_overrides: "Event date change",
  artists: "Artist",
  artist_genres: "Artist genre",
  event_types: "Event type",
  genres: "Genre",
  products: "Product",
  // Audit entries recorded before the table was renamed keep the old name.
  bar_products: "Product",
  product_locations: "Product par level",
  bar_product_locations: "Product par level",
  vendors: "Vendor",
  vendor_contacts: "Vendor contact",
  vendor_ordering_credentials: "Vendor ordering login",
  inventory_counts: "Inventory count",
  inventory_count_lines: "Count line",
  purchase_orders: "Order",
  purchase_order_lines: "Order line",
  admin_users: "User",
  admin_user_roles: "User role",
  people: "Person",
  person_roles: "Role assignment",
  person_locations: "Person location",
  staff_roles: "Role",
  staff_role_permissions: "Role permission",
  organizations: "Organization",
  locations: "Location",
}

const ACTION_LABELS: Record<string, string> = {
  insert: "Created",
  update: "Updated",
  delete: "Deleted",
  password_reset: "Password reset",
}

/** Values that are secrets or too noisy to show in the history view. */
const HIDDEN_FIELDS = new Set(["password_ciphertext", "password_nonce", "username_ciphertext", "username_nonce", "description_html"])

interface AuditRow {
  id: number
  occurred_at: string
  actor_email: string | null
  actor_name: string | null
  table_name: string
  record_id: string | null
  action: string
  old_values: Record<string, unknown> | null
  new_values: Record<string, unknown> | null
  changed_fields: string[] | null
}

function show(value: unknown) {
  if (value === null || value === undefined || value === "") return "empty"
  const text = typeof value === "object" ? JSON.stringify(value) : String(value)
  return text.length > 80 ? `${text.slice(0, 77)}...` : text
}

function describeName(row: AuditRow) {
  const v = row.new_values ?? row.old_values ?? {}
  const name = v.name ?? v.title ?? v.email ?? v.order_number ?? v.count_date
  return name ? String(name) : null
}

export default async function HistoryPage({ searchParams }: { searchParams: Promise<{ area?: string; page?: string }> }) {
  const { email, supabase } = await requireAdmin("audit.view")
  const params = await searchParams
  const area = params.area && AREAS[params.area] ? params.area : null
  const page = Math.max(1, Number.parseInt(params.page ?? "1", 10) || 1)

  let query = supabase
    .from("audit_log")
    .select("id, occurred_at, actor_email, actor_name, table_name, record_id, action, old_values, new_values, changed_fields")
    .order("occurred_at", { ascending: false })
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
  if (area) query = query.in("table_name", AREAS[area].tables)

  const { data, error } = await query
  const rows = (data ?? []) as AuditRow[]
  const hasMore = rows.length > PAGE_SIZE
  const visible = rows.slice(0, PAGE_SIZE)
  const nameOf = await loadStaffNames(supabase, visible.map((r) => r.actor_email))
  const actorLabel = (row: AuditRow) => {
    const resolved = nameOf(row.actor_email)
    if (resolved && resolved !== row.actor_email) return resolved
    return row.actor_name?.trim() || row.actor_email || "System"
  }

  const href = (next: { area?: string | null; page?: number }) => {
    const q = new URLSearchParams()
    const a = next.area === undefined ? area : next.area
    if (a) q.set("area", a)
    if (next.page && next.page > 1) q.set("page", String(next.page))
    const s = q.toString()
    return `/admin/settings/history${s ? `?${s}` : ""}`
  }

  return (
    <AdminShell email={email}>
      <div className="mb-6 flex flex-col gap-1">
        <h1 className="text-balance text-2xl font-semibold text-foreground">Change History</h1>
        <p className="text-pretty text-sm leading-relaxed text-muted-foreground">
          Every change made in the admin area, with who made it and when.
        </p>
      </div>

      <nav aria-label="Filter by area" className="mb-4 flex flex-wrap gap-2">
        {[{ key: null as string | null, label: "All" }, ...Object.entries(AREAS).map(([key, a]) => ({ key, label: a.label }))].map(
          (f) => (
            <Link
              key={f.key ?? "all"}
              href={href({ area: f.key, page: 1 })}
              aria-current={area === f.key ? "true" : undefined}
              className={cn(
                "rounded-full border px-3 py-1 text-sm font-medium transition-colors",
                area === f.key
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border text-muted-foreground hover:text-foreground",
              )}
            >
              {f.label}
            </Link>
          ),
        )}
      </nav>

      {error ? (
        <p role="alert" className="mb-6 rounded-md border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
          Could not load history: {error.message}
        </p>
      ) : null}

      {visible.length === 0 && !error ? (
        <p className="rounded-lg border border-border bg-card p-8 text-center text-sm text-muted-foreground">
          No changes recorded yet.
        </p>
      ) : (
        <ol className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
          {visible.map((row) => {
            const fields = (row.changed_fields ?? []).filter((f) => !HIDDEN_FIELDS.has(f))
            const name = describeName(row)
            return (
              <li key={row.id} className="flex flex-col gap-2 p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <p className="text-sm text-foreground">
                    <span className="font-semibold">{actorLabel(row)}</span>{" "}
                    <span className="text-muted-foreground">{(ACTION_LABELS[row.action] ?? row.action).toLowerCase()}</span>{" "}
                    <span className="font-medium">{TABLE_LABELS[row.table_name] ?? row.table_name}</span>
                    {name ? <span className="text-muted-foreground"> &middot; {name}</span> : null}
                  </p>
                  <time dateTime={row.occurred_at} className="text-xs tabular-nums text-muted-foreground">
                    {formatDateTime(row.occurred_at)}
                  </time>
                </div>
                {row.action === "update" && fields.length > 0 ? (
                  <ul className="flex flex-col gap-1 text-xs leading-relaxed text-muted-foreground">
                    {fields.map((f) => (
                      <li key={f}>
                        <span className="font-mono text-foreground">{f}</span>: {show(row.old_values?.[f])}
                        {" → "}
                        <span className="text-foreground">{show(row.new_values?.[f])}</span>
                      </li>
                    ))}
                  </ul>
                ) : row.action === "update" && (row.changed_fields?.length ?? 0) > 0 ? (
                  <p className="text-xs text-muted-foreground">Protected fields changed.</p>
                ) : null}
              </li>
            )
          })}
        </ol>
      )}

      {page > 1 || hasMore ? (
        <div className="mt-4 flex justify-between">
          {page > 1 ? (
            <Link href={href({ page: page - 1 })} className="text-sm font-medium text-primary underline-offset-4 hover:underline">
              Newer
            </Link>
          ) : (
            <span />
          )}
          {hasMore ? (
            <Link href={href({ page: page + 1 })} className="text-sm font-medium text-primary underline-offset-4 hover:underline">
              Older
            </Link>
          ) : null}
        </div>
      ) : null}
    </AdminShell>
  )
}
