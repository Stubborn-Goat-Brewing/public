import { cache } from "react"
import { redirect } from "next/navigation"
import type { SupabaseClient } from "@supabase/supabase-js"
import { createSessionClient } from "@/lib/supabase/session"
import { hasAny, type Permission } from "@/lib/admin/permissions"
import { hasWorkspaceGoogleIdentity, isStaffEmail } from "@/lib/admin/sso"

export interface AdminSession {
  userId: string
  email: string
  displayName: string | null
  roles: string[]
  permissions: Permission[]
  supabase: SupabaseClient
}

interface StaffProfileRow {
  user_id: string
  email: string
  display_name: string | null
  is_active: boolean
  roles: string[]
  permissions: Permission[]
}

/**
 * Loads the signed-in staff member once per request.
 *
 * Roles and permissions come from `my_staff_profile()`, which reads the
 * `admin_users`, `people`, and `person_roles` tables. Never derive them from
 * `user_metadata`: users can write their own metadata, so a metadata flag
 * would be self-grantable.
 */
const loadSession = cache(async (): Promise<AdminSession | "signed_out" | "not_staff"> => {
  const supabase = await createSessionClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return "signed_out"

  // Two ways in: company accounts through Workspace Google (OAuth), everyone
  // else through an emailed one-time code. Older accounts may still have a
  // password in Supabase Auth, so password sessions are never accepted, and a
  // company address can't skip Google by using a code.
  const { data: claimsData } = await supabase.auth.getClaims()
  const amr = (claimsData?.claims as { amr?: { method?: string }[] } | undefined)?.amr ?? []
  const methods = new Set(amr.map((entry) => entry.method))
  const viaGoogle = methods.has("oauth") && hasWorkspaceGoogleIdentity(user)
  const viaEmailCode =
    (methods.has("otp") || methods.has("magiclink")) && !!user.email_confirmed_at && !isStaffEmail(user.email)
  if (!viaGoogle && !viaEmailCode) return "not_staff"

  const { data } = await supabase.rpc("my_staff_profile")
  const profile = data as StaffProfileRow | null
  if (!profile || !profile.is_active || profile.roles.length === 0) return "not_staff"

  return {
    userId: user.id,
    email: user.email ?? profile.email,
    displayName: profile.display_name,
    roles: profile.roles,
    permissions: profile.permissions,
    supabase,
  }
})

/**
 * Authorization boundary for admin pages. Pass the permission(s) the page
 * needs; the user must hold at least one. Database RLS and RPC checks enforce
 * the same permissions, so this is about showing the right page, not the only
 * line of defense.
 */
export async function requireAdmin(permission?: Permission | Permission[]): Promise<AdminSession> {
  const session = await loadSession()

  if (session === "signed_out") redirect("/admin/login")
  if (session === "not_staff") {
    const supabase = await createSessionClient()
    await supabase.auth.signOut()
    redirect("/admin/login?error=not_authorized")
  }
  if (permission && !hasAny(session.permissions, permission)) redirect("/admin?denied=1")

  return session
}

/**
 * Non-redirecting variant for server actions. Returns null when the user is
 * signed out, deactivated, or lacks the permission.
 */
export async function getAdminSession(permission?: Permission | Permission[]): Promise<AdminSession | null> {
  const session = await loadSession()
  if (typeof session === "string") return null
  if (permission && !hasAny(session.permissions, permission)) return null
  return session
}

/** For the shell/nav: the current user's permissions, or none when signed out. */
export async function currentPermissions(): Promise<Permission[]> {
  const session = await loadSession()
  return typeof session === "string" ? [] : session.permissions
}
