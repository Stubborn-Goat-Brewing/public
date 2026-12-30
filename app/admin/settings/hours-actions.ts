"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { getAdminSession } from "@/lib/admin/guard"

type Result = { ok: boolean; error?: string }

const DENIED: Result = { ok: false, error: "You do not have permission to do that, or your session expired." }

function revalidateHours() {
  revalidatePath("/admin/settings/hours")
  revalidatePath("/admin/calendar")
}

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a valid time.")

const hoursSchema = z.object({
  locationId: z.number().int().positive(),
  hours: z
    .array(
      z
        .object({ weekday: z.number().int().min(0).max(6), opens_at: time, closes_at: time })
        .refine((h) => h.opens_at !== h.closes_at, { message: "Opening and closing times can't be the same." }),
    )
    .max(7)
    .refine((rows) => new Set(rows.map((r) => r.weekday)).size === rows.length, { message: "Each day can only appear once." }),
})

export async function saveLocationHours(input: unknown): Promise<Result> {
  const session = await getAdminSession("hours.manage")
  if (!session) return DENIED
  const parsed = hoursSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid hours." }

  const { error } = await session.supabase.rpc("save_location_hours", {
    p_location_id: parsed.data.locationId,
    p_hours: parsed.data.hours,
  })
  if (error) return { ok: false, error: error.message }
  revalidateHours()
  return { ok: true }
}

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
  const session = await getAdminSession("hours.manage")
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
  revalidateHours()
  return { ok: true }
}

export async function deleteClosedDay(id: unknown): Promise<Result> {
  const session = await getAdminSession("hours.manage")
  if (!session) return DENIED
  const parsed = z.string().uuid().safeParse(id)
  if (!parsed.success) return { ok: false, error: "Invalid closure." }
  const { error, count } = await session.supabase
    .from("closed_days")
    .delete({ count: "exact" })
    .eq("id", parsed.data)
  if (error) return { ok: false, error: error.message }
  if (!count) return { ok: false, error: "That closure was already removed." }
  revalidateHours()
  return { ok: true }
}
