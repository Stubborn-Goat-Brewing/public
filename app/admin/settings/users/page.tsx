import type { Metadata } from "next"
import { requireAdmin } from "@/lib/admin/guard"
import { AdminShell } from "@/components/admin/admin-shell"
import {
  UsersTable,
  type LocationOption,
  type RoleAssignment,
  type RoleOption,
  type StaffUser,
} from "@/components/admin/settings/users-table"

export const metadata: Metadata = {
  title: "Users | Admin",
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

export default async function UsersPage() {
  const { email, userId, supabase } = await requireAdmin("users.manage")

  const [usersRes, peopleRes, rolesRes, locationsRes] = await Promise.all([
    supabase.from("admin_users").select("user_id, email, display_name, is_active").order("email"),
    supabase.from("people").select("user_id, person_roles(role_key, location_id)").not("user_id", "is", null),
    supabase
      .from("staff_roles")
      .select("key, name, description, grants_all, is_archived")
      .order("sort_order"),
    supabase.from("locations").select("id, name").order("sort_order"),
  ])

  const assignmentsByUser = new Map<string, RoleAssignment[]>(
    (peopleRes.data ?? []).map((p) => [
      p.user_id as string,
      ((p.person_roles as RoleAssignment[] | null) ?? []).map((r) => ({
        role_key: r.role_key,
        location_id: r.location_id ?? null,
      })),
    ]),
  )

  const users: StaffUser[] = (usersRes.data ?? []).map((u) => ({
    user_id: u.user_id as string,
    email: u.email as string,
    display_name: (u.display_name as string | null) ?? null,
    is_active: u.is_active as boolean,
    assignments: assignmentsByUser.get(u.user_id as string) ?? [],
  }))
  const roles = (rolesRes.data ?? []) as RoleOption[]
  const locations = (locationsRes.data ?? []) as LocationOption[]
  const loadError = usersRes.error ?? peopleRes.error ?? rolesRes.error ?? locationsRes.error

  return (
    <AdminShell email={email}>
      <div className="mb-6 flex flex-col gap-1">
        <h1 className="text-balance text-2xl font-semibold text-foreground">Users</h1>
        <p className="text-pretty text-sm leading-relaxed text-muted-foreground">
          Everyone who signs in to the admin area. A user&apos;s roles decide which workflows they can open, at every
          location or only the ones you pick.
        </p>
      </div>

      {loadError ? (
        <p role="alert" className="mb-6 rounded-md border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
          Could not load users: {loadError.message}
        </p>
      ) : null}

      <UsersTable users={users} roles={roles} locations={locations} currentUserId={userId} />
    </AdminShell>
  )
}
