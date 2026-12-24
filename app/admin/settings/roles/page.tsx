import type { Metadata } from "next"
import { requireAdmin } from "@/lib/admin/guard"
import { AdminShell } from "@/components/admin/admin-shell"
import { RolesTable, type PermissionOption, type RoleRecord } from "@/components/admin/settings/roles-table"

export const metadata: Metadata = {
  title: "Roles | Admin",
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

export default async function RolesPage() {
  const { email, supabase } = await requireAdmin("users.manage")

  const [rolesRes, grantsRes, permsRes, holdersRes] = await Promise.all([
    supabase
      .from("staff_roles")
      .select("key, name, description, grants_all, source, is_archived, needs_review")
      .order("sort_order"),
    supabase.from("staff_role_permissions").select("role_key, permission_key"),
    supabase.from("staff_permissions").select("key, label, description").order("sort_order"),
    supabase.from("person_roles").select("role_key, person_id"),
  ])

  const grants = new Map<string, string[]>()
  for (const g of grantsRes.data ?? []) {
    grants.set(g.role_key as string, [...(grants.get(g.role_key as string) ?? []), g.permission_key as string])
  }
  const holders = new Map<string, Set<string>>()
  for (const h of holdersRes.data ?? []) {
    const set = holders.get(h.role_key as string) ?? new Set<string>()
    set.add(h.person_id as string)
    holders.set(h.role_key as string, set)
  }

  const roles: RoleRecord[] = (rolesRes.data ?? []).map((r) => ({
    key: r.key as string,
    name: r.name as string,
    description: (r.description as string | null) ?? "",
    grants_all: r.grants_all as boolean,
    source: r.source as "system" | "toast",
    is_archived: r.is_archived as boolean,
    needs_review: r.needs_review as boolean,
    permissions: grants.get(r.key as string) ?? [],
    people: holders.get(r.key as string)?.size ?? 0,
  }))
  const permissions = (permsRes.data ?? []) as PermissionOption[]
  const loadError = rolesRes.error ?? grantsRes.error ?? permsRes.error ?? holdersRes.error

  return (
    <AdminShell email={email}>
      <div className="mb-6 flex flex-col gap-1">
        <h1 className="text-balance text-2xl font-semibold text-foreground">Roles</h1>
        <p className="text-pretty text-sm leading-relaxed text-muted-foreground">
          A role is a named set of permissions. Give people roles on the Users page. Jobs imported from Toast will appear
          here too, so you can decide what each one can do.
        </p>
      </div>

      {loadError ? (
        <p role="alert" className="mb-6 rounded-md border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
          Could not load roles: {loadError.message}
        </p>
      ) : null}

      <RolesTable roles={roles} permissions={permissions} />
    </AdminShell>
  )
}
