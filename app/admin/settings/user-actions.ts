"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { getAdminSession } from "@/lib/admin/guard"
import { createAdminClient } from "@/lib/supabase/session"
import { isStaffEmail, STAFF_EMAIL_DOMAIN } from "@/lib/admin/sso"

type Result = { ok: boolean; error?: string }

const DENIED: Result = { ok: false, error: "You do not have permission to manage users, or your session expired." }
const ROLE_KEYS = ["system_admin", "inventory_submitter", "inventory_manager", "ordering_manager", "event_manager"] as const

const password = z.string().min(10, "Passwords must be at least 10 characters.").max(72)
const roles = z.array(z.enum(ROLE_KEYS)).min(1, "Assign at least one role.")
const displayName = z.string().trim().max(120).optional().transform((v) => v || null)

const createSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email("Enter a valid email address.")
    .max(254)
    .refine(isStaffEmail, `Staff must use an @${STAFF_EMAIL_DOMAIN} address.`),
  display_name: displayName,
  roles,
  // Optional: Google sign-in users don't need one.
  password: z.union([z.literal(""), password]).optional().transform((v) => v || undefined),
})

const updateSchema = z.object({
  user_id: z.string().uuid(),
  display_name: displayName,
  is_active: z.boolean(),
  roles,
})

const resetSchema = z.object({ user_id: z.string().uuid(), password })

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
      password: v.password,
      email_confirm: true,
    })
    if (error || !data.user) return { ok: false, error: error?.message ?? "Could not create the account." }
    userId = data.user.id
    createdHere = true
  }

  const { error } = await session.supabase.rpc("save_staff_user", {
    p_user_id: userId,
    p_display_name: v.display_name,
    p_is_active: true,
    p_roles: v.roles,
  })
  if (error) {
    if (createdHere) await createAdminClient().auth.admin.deleteUser(userId)
    return { ok: false, error: error.message }
  }

  revalidatePath("/admin/settings/users")
  return { ok: true }
}

export async function updateStaffUser(input: unknown): Promise<Result> {
  const parsed = updateSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  const session = await getAdminSession("users.manage")
  if (!session) return DENIED
  const v = parsed.data

  const { error } = await session.supabase.rpc("save_staff_user", {
    p_user_id: v.user_id,
    p_display_name: v.display_name,
    p_is_active: v.is_active,
    p_roles: v.roles,
  })
  if (error) return { ok: false, error: error.message }

  if (!v.is_active) {
    // End any open sessions so a deactivated user is signed out everywhere.
    await createAdminClient().auth.admin.signOut(v.user_id).catch(() => {})
  }

  revalidatePath("/admin/settings/users")
  return { ok: true }
}

export async function resetStaffPassword(input: unknown): Promise<Result> {
  const parsed = resetSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  const session = await getAdminSession("users.manage")
  if (!session) return DENIED
  const v = parsed.data

  const { data: staff } = await session.supabase.from("admin_users").select("user_id").eq("user_id", v.user_id).maybeSingle()
  if (!staff) return { ok: false, error: "Staff account not found." }

  const { error } = await createAdminClient().auth.admin.updateUserById(v.user_id, { password: v.password })
  if (error) return { ok: false, error: error.message }

  await session.supabase.rpc("log_staff_password_reset", { p_user_id: v.user_id })
  return { ok: true }
}
