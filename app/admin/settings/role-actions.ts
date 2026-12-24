"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { getAdminSession } from "@/lib/admin/guard"
import { PERMISSIONS } from "@/lib/admin/permissions"

type Result = { ok: boolean; error?: string }

const DENIED: Result = { ok: false, error: "You do not have permission to manage roles, or your session expired." }
const roleKey = z.string().trim().min(1).max(80).regex(/^[a-z0-9_]+$/, "Unknown role.")

const saveSchema = z.object({
  key: roleKey.nullable(),
  name: z.string().trim().min(1, "Enter a role name.").max(80, "Role names are up to 80 characters."),
  description: z.string().trim().max(300, "Description is too long.").default(""),
  permissions: z.array(z.enum(PERMISSIONS)).max(PERMISSIONS.length),
})

const archiveSchema = z.object({ key: roleKey, archived: z.boolean() })

function revalidate() {
  revalidatePath("/admin/settings/roles")
  revalidatePath("/admin/settings/users")
  revalidatePath("/admin", "layout")
}

export async function saveRole(input: unknown): Promise<Result> {
  const parsed = saveSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input." }
  const session = await getAdminSession("users.manage")
  if (!session) return DENIED
  const v = parsed.data

  const { error } = await session.supabase.rpc("save_staff_role", {
    p_key: v.key,
    p_name: v.name,
    p_description: v.description,
    p_permissions: [...new Set(v.permissions)],
  })
  if (error) return { ok: false, error: error.message }
  revalidate()
  return { ok: true }
}

export async function setRoleArchived(input: unknown): Promise<Result> {
  const parsed = archiveSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: "Invalid input." }
  const session = await getAdminSession("users.manage")
  if (!session) return DENIED

  const { error } = await session.supabase.rpc("set_staff_role_archived", {
    p_key: parsed.data.key,
    p_archived: parsed.data.archived,
  })
  if (error) return { ok: false, error: error.message }
  revalidate()
  return { ok: true }
}
