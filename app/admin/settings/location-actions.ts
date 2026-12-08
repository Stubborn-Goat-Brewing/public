"use server"

import { revalidatePath, revalidateTag } from "next/cache"
import { z } from "zod"
import { getAdminSession } from "@/lib/admin/guard"
import { EVENTS_CACHE_TAG } from "@/lib/events/fetch"

type Result = { ok: boolean; error?: string; id?: string }

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => (v ? v : null))

const locationSchema = z.object({
  id: z.number().int().positive().nullable().optional(),
  name: z.string().trim().min(1, "Enter a location name.").max(80),
  address: optionalText(300),
  phone: optionalText(40),
  is_active: z.boolean(),
  opens_on: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid opening date.")
    .nullable()
    .optional()
    .or(z.literal("").transform(() => null))
    .transform((v) => v ?? null),
})

export async function saveLocation(input: unknown): Promise<Result> {
  const parsed = locationSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input." }
  const v = parsed.data
  const session = await getAdminSession()
  if (!session) return { ok: false, error: "Your session expired. Sign in again." }
  const { supabase } = session

  let previousName: string | null = null
  if (v.id) {
    const { data: existing } = await supabase.from("locations").select("name").eq("id", v.id).maybeSingle()
    previousName = (existing?.name as string | undefined) ?? null
  }

  const { data, error } = await supabase.rpc("save_location", {
    p_id: v.id ?? null,
    p_name: v.name,
    p_address: v.address,
    p_phone: v.phone,
    p_is_active: v.is_active,
    p_opens_on: v.opens_on,
  })
  if (error) return { ok: false, error: error.message }

  // Events store the location by name, so carry a rename through to them.
  let eventsRenamed = false
  if (previousName && previousName !== v.name) {
    const { error: renameError } = await supabase
      .from("events")
      .update({ location: v.name })
      .eq("location", previousName)
    if (renameError) {
      return { ok: false, error: `Location saved, but its events could not be updated: ${renameError.message}` }
    }
    eventsRenamed = true
  }

  revalidatePath("/admin/settings/locations")
  revalidatePath("/admin/inventory", "layout")
  revalidatePath("/admin/events", "layout")
  if (eventsRenamed) {
    revalidatePath("/events", "layout")
    revalidatePath("/")
    revalidateTag(EVENTS_CACHE_TAG)
  }
  return { ok: true, id: data == null ? undefined : String(data) }
}
