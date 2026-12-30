"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { getAdminSession } from "@/lib/admin/guard"

type Result = { ok: boolean; error?: string }

const DENIED: Result = { ok: false, error: "You do not have permission to do that, or your session expired." }
const COMPANY_PATH = "/admin/settings/company"

const optionalName = z
  .string()
  .trim()
  .max(200, "Keep names under 200 characters.")
  .nullable()
  .transform((v) => (v ? v : null))

const profileSchema = z.object({
  legalName: optionalName,
  dbaName: optionalName,
  fein: z
    .string()
    .trim()
    .nullable()
    .transform((v) => {
      if (!v) return null
      const digits = v.replace(/\D/g, "")
      return digits.length === 9 ? `${digits.slice(0, 2)}-${digits.slice(2)}` : v
    })
    .refine((v) => v === null || /^\d{2}-\d{7}$/.test(v), { message: "FEIN must be 9 digits, like 12-3456789." }),
})

export async function saveCompanyProfile(input: unknown): Promise<Result> {
  const session = await getAdminSession("settings.manage")
  if (!session) return DENIED
  const parsed = profileSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input." }
  const v = parsed.data

  const { error } = await session.supabase.rpc("save_company_profile", {
    p_legal_name: v.legalName,
    p_dba_name: v.dbaName,
    p_fein: v.fein,
  })
  if (error) return { ok: false, error: error.message }
  revalidatePath(COMPANY_PATH)
  return { ok: true }
}
