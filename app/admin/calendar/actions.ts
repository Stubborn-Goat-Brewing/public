"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { getAdminSession } from "@/lib/admin/guard"

type Result = { ok: boolean; error?: string }

const DENIED: Result = { ok: false, error: "You do not have permission to do that, or your session expired." }
const CALENDAR_PATH = "/admin/calendar"
const COMPANY_PATH = "/admin/settings/company"
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a valid date.")

const closedDaySchema = z
  .object({
    name: z.string().trim().min(1, "Enter a name, like Christmas Day.").max(120),
    locationId: z.number().int().positive().nullable(),
    startsOn: isoDate,
    endsOn: isoDate,
    notes: z.string().trim().max(500).nullable(),
  })
  .refine((v) => v.endsOn >= v.startsOn, { message: "The last day can't be before the first day." })
  .refine((v) => (Date.parse(v.endsOn) - Date.parse(v.startsOn)) / 86_400_000 <= 366, {
    message: "A closure can be at most a year long.",
  })

export async function saveClosedDay(input: unknown): Promise<Result> {
  const session = await getAdminSession("settings.manage")
  if (!session) return DENIED
  const parsed = closedDaySchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input." }
  const v = parsed.data
  const db = session.supabase

  if (v.locationId !== null) {
    const { count } = await db.from("locations").select("id", { count: "exact", head: true }).eq("id", v.locationId)
    if (!count) return { ok: false, error: "That location no longer exists." }
  }

  const { error } = await db.from("closed_days").insert({
    name: v.name,
    location_id: v.locationId,
    starts_on: v.startsOn,
    ends_on: v.endsOn,
    notes: v.notes || null,
  })
  if (error) return { ok: false, error: error.code === "23514" ? "One of the values is out of range." : error.message }
  revalidatePath(CALENDAR_PATH)
  revalidatePath(COMPANY_PATH)
  return { ok: true }
}

export async function deleteClosedDay(id: unknown): Promise<Result> {
  const session = await getAdminSession("settings.manage")
  if (!session) return DENIED
  const parsed = z.string().uuid().safeParse(id)
  if (!parsed.success) return { ok: false, error: "Invalid closure." }
  const { error, count } = await session.supabase
    .from("closed_days")
    .delete({ count: "exact" })
    .eq("id", parsed.data)
  if (error) return { ok: false, error: error.message }
  if (!count) return { ok: false, error: "That closure was already removed." }
  revalidatePath(CALENDAR_PATH)
  revalidatePath(COMPANY_PATH)
  return { ok: true }
}
