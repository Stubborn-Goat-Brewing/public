"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { getAdminSession } from "@/lib/admin/guard"
import { createAdminClient } from "@/lib/supabase/session"
import { isStaffEmail } from "@/lib/admin/sso"
import { sendStaffInvite } from "@/lib/admin/email-code"

type Result = { ok: boolean; error?: string; message?: string }

const DENIED: Result = { ok: false, error: "You do not have permission to manage users, or your session expired." }

/** A null location means the role applies at every location. The database checks that roles and locations exist. */
const assignments = z
  .array(
    z.object({
      role_key: z.string().trim().min(1).max(80).regex(/^[a-z0-9_]+$/, "Unknown role."),
      location_id: z.number().int().positive().max(32767).nullable(),
    }),
  )
  .min(1, "Assign at least one role.")
  .max(100, "Too many role assignments.")
const displayName = z.string().trim().max(120).optional().transform((v) => v || null)

const createSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address.").max(254),
  display_name: displayName,
  assignments,
})

const updateSchema = z.object({
  user_id: z.string().uuid(),
  display_name: displayName,
  is_active: z.boolean(),
  assignments,
})

function firstIssue(error: z.ZodError) {
  return error.issues[0]?.message ?? "Invalid input."
}

/**
 * Creates (or attaches) a sign-in account and records it as staff.
 *
 * The service-role client is used only for the Auth admin calls the session
 * key cannot make, and only after the caller's `users.manage` permission has
 * been checked. The staff record itself is written through the caller's
 * session so the change history records who did it.
 */
export async function createStaffUser(input: unknown): Promise<Result> {
  const parsed = createSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  const session = await getAdminSession("users.manage")
  if (!session) return DENIED
  const v = parsed.data

  const { data: existingId, error: lookupError } = await session.supabase.rpc("find_auth_user_id", { p_email: v.email })
  if (lookupError) return { ok: false, error: lookupError.message }

  let userId = existingId as string | null
  let createdHere = false
  if (userId) {
    const { data: staff } = await session.supabase.from("admin_users").select("user_id").eq("user_id", userId).maybeSingle()
    if (staff) return { ok: false, error: "That email already has a staff account. Edit it from the list instead." }
  } else {
    const { data, error } = await createAdminClient().auth.admin.createUser({
      email: v.email,
      email_confirm: true,
    })
    if (error || !data.user) return { ok: false, error: error?.message ?? "Could not create the account." }
    userId = data.user.id
    createdHere = true
  }

  const { error } = await session.supabase.rpc("save_person_access", {
    p_user_id: userId,
    p_display_name: v.display_name,
    p_is_active: true,
    p_assignments: v.assignments,
  })
  if (error) {
    if (createdHere) await createAdminClient().auth.admin.deleteUser(userId)
    return { ok: false, error: error.message }
  }

  revalidatePath("/admin/settings/users")
  revalidatePath("/admin/settings/roles")

  if (isStaffEmail(v.email)) return { ok: true, message: "User added. They sign in with Google." }
  const sent = await sendStaffInvite(v.email, v.display_name, session.displayName ?? session.email)
  return sent
    ? { ok: true, message: `User added. We emailed ${v.email} an invite.` }
    : { ok: true, message: "User added, but the invite email didn't send. Use Send invite again." }
}

/** Re-sends the sign-in invite to an active staff member who signs in with an emailed code. */
export async function resendStaffInvite(userId: unknown): Promise<Result> {
  const parsed = z.string().uuid().safeParse(userId)
  if (!parsed.success) return { ok: false, error: "Unknown user." }
  const session = await getAdminSession("users.manage")
  if (!session) return DENIED

  const { data: user } = await session.supabase
    .from("admin_users")
    .select("email, display_name, is_active")
    .eq("user_id", parsed.data)
    .maybeSingle()
  if (!user) return { ok: false, error: "Unknown user." }
  if (!user.is_active) return { ok: false, error: "Reactivate this user before sending an invite." }
  if (isStaffEmail(user.email)) return { ok: false, error: "Company accounts sign in with Google, so no invite is needed." }

  const sent = await sendStaffInvite(user.email, user.display_name, session.displayName ?? session.email)
  return sent ? { ok: true, message: `Invite sent to ${user.email}.` } : { ok: false, error: "The invite email didn't send. Try again." }
}

export async function updateStaffUser(input: unknown): Promise<Result> {
  const parsed = updateSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  const session = await getAdminSession("users.manage")
  if (!session) return DENIED
  const v = parsed.data

  const { error } = await session.supabase.rpc("save_person_access", {
    p_user_id: v.user_id,
    p_display_name: v.display_name,
    p_is_active: v.is_active,
    p_assignments: v.assignments,
  })
  if (error) return { ok: false, error: error.message }

  if (!v.is_active) {
    // End any open sessions so a deactivated user is signed out everywhere.
    await createAdminClient().auth.admin.signOut(v.user_id).catch(() => {})
  }

  revalidatePath("/admin/settings/users")
  revalidatePath("/admin/settings/roles")
  return { ok: true }
}
