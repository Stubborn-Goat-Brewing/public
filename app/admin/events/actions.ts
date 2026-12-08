"use server"

import { revalidatePath, revalidateTag } from "next/cache"
import { createClient as createSupabaseClient } from "@supabase/supabase-js"
import { getAdminSession } from "@/lib/admin/guard"
import { EVENTS_CACHE_TAG } from "@/lib/events/fetch"
import { eventFormSchema, toEventRow, type EventFormValues } from "@/lib/admin/event-schema"
import { sanitizeHtml } from "@/lib/sanitize-html"

export interface ActionResult {
  ok: boolean
  error?: string
  /** Field-level errors keyed by form field name. */
  fieldErrors?: Record<string, string>
  eventId?: string
}

const EVENT_IMAGE_BUCKET = "event-images"
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const ALLOWED_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
])

export type UploadEventImageResult = { ok: true; url: string } | { ok: false; error: string }

/**
 * Uploads an event image to Supabase Storage and returns its public URL.
 *
 * Uses the service-role key so the upload bypasses storage RLS - the admin
 * session is already verified here, and the browser client never sees that key.
 * The returned public URL is what gets saved into events.image_url.
 */
export async function uploadEventImage(formData: FormData): Promise<UploadEventImageResult> {
  const session = await getAdminSession("events.manage")
  if (!session) return { ok: false, error: "You do not have permission to do that, or your session expired." }

  const file = formData.get("file")
  if (!(file instanceof File) || file.size === 0) {
    return { ok: false, error: "Choose an image to upload." }
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return { ok: false, error: "Image must be 5MB or smaller." }
  }
  if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
    return { ok: false, error: "Use a JPG, PNG, WebP, GIF, or AVIF image." }
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !serviceKey) {
    return { ok: false, error: "Image uploads are not configured." }
  }

  const admin = createSupabaseClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const extension = file.name.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg"
  const path = `${crypto.randomUUID()}.${extension}`

  const { error } = await admin.storage
    .from(EVENT_IMAGE_BUCKET)
    .upload(path, file, { contentType: file.type, upsert: false })

  if (error) return { ok: false, error: error.message }

  const {
    data: { publicUrl },
  } = admin.storage.from(EVENT_IMAGE_BUCKET).getPublicUrl(path)

  return { ok: true, url: publicUrl }
}

/** Revalidates every surface that renders calendar data. */
function revalidateEventSurfaces() {
  revalidatePath("/admin/events")
  revalidatePath("/events")
  revalidatePath("/")
  // Bust the cached homepage "Upcoming Events" feed so edits show immediately.
  revalidateTag(EVENTS_CACHE_TAG, "max")
}

const UNAUTHORIZED: ActionResult = {
  ok: false,
  error: "You do not have permission to do that, or your session expired.",
}

/**
 * Maps a Postgres error to a message worth showing.
 *
 * Constraint names are translated to plain English; anything unrecognised gets
 * a generic message, since raw driver text can leak schema details.
 */
function describeDbError(error: { message: string; code?: string }): string {
  const text = error.message

  if (text.includes("events_multi_day_requires_end_date")) {
    return "Multi-day events need an end date after the start date."
  }
  if (text.includes("events_point_in_time_requires_times")) {
    return "Timed events need both a start and end time."
  }
  if (text.includes("events_all_day_has_no_times")) {
    return "All-day events cannot have start or end times."
  }
  if (text.includes("events_weekly_requires_days")) {
    return "Weekly events need at least one weekday selected."
  }
  if (text.includes("events_recurring_requires_frequency")) {
    return "Recurring events need a repeat frequency."
  }
  if (text.includes("events_title_not_blank")) {
    return "The title cannot be blank."
  }
  if (error.code === "23505" || error.code === "23503") {
    return "That event type or artist no longer exists. Reload and try again."
  }
  if (error.code === "42501") {
    return "You do not have permission to make that change."
  }

  console.log("[v0] unmapped event db error:", error.code, text)
  return "Could not save the event. Please try again."
}

/** Replaces the artist lineup for an event. */
async function syncArtists(
  supabase: NonNullable<Awaited<ReturnType<typeof getAdminSession>>>["supabase"],
  eventId: string,
  artistIds: string[],
) {
  // Clear links that are no longer selected, then upsert the current set. This
  // keeps sort_order aligned with the order shown in the form.
  const { error: deleteError } = await supabase
    .from("event_artists")
    .delete()
    .eq("event_id", eventId)
  if (deleteError) return deleteError

  if (artistIds.length === 0) return null

  const rows = artistIds.map((artistId, index) => ({
    event_id: eventId,
    artist_id: artistId,
    sort_order: index,
  }))

  const { error: insertError } = await supabase.from("event_artists").insert(rows)
  return insertError
}

export async function createEvent(values: EventFormValues): Promise<ActionResult> {
  const session = await getAdminSession("events.manage")
  if (!session) return UNAUTHORIZED

  const parsed = eventFormSchema.safeParse(values)
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {}
    for (const issue of parsed.error.issues) {
      const key = issue.path.join(".")
      if (key && !fieldErrors[key]) fieldErrors[key] = issue.message
    }
    return { ok: false, error: "Please fix the highlighted fields.", fieldErrors }
  }

  const createRow = toEventRow(parsed.data)
  createRow.description = sanitizeHtml(createRow.description)

  const { data, error } = await session.supabase
    .from("events")
    .insert(createRow)
    .select("id")
    .single()

  if (error) return { ok: false, error: describeDbError(error) }

  const artistError = await syncArtists(session.supabase, data.id, parsed.data.artist_ids)
  if (artistError) {
    return {
      ok: false,
      error: "The event was saved, but the lineup could not be attached.",
      eventId: data.id,
    }
  }

  revalidateEventSurfaces()
  return { ok: true, eventId: data.id }
}

export async function updateEvent(eventId: string, values: EventFormValues): Promise<ActionResult> {
  const session = await getAdminSession("events.manage")
  if (!session) return UNAUTHORIZED

  const parsed = eventFormSchema.safeParse(values)
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {}
    for (const issue of parsed.error.issues) {
      const key = issue.path.join(".")
      if (key && !fieldErrors[key]) fieldErrors[key] = issue.message
    }
    return { ok: false, error: "Please fix the highlighted fields.", fieldErrors }
  }

  const row = toEventRow(parsed.data)
  row.description = sanitizeHtml(row.description)

  const { error } = await session.supabase.from("events").update(row).eq("id", eventId)
  if (error) return { ok: false, error: describeDbError(error) }

  const artistError = await syncArtists(session.supabase, eventId, parsed.data.artist_ids)
  if (artistError) {
    return { ok: false, error: "The event was saved, but the lineup could not be updated." }
  }

  // Switching away from recurring leaves per-date overrides orphaned; they would
  // silently reapply if the event were switched back, so clear them.
  if (parsed.data.occurrence_type !== "recurring") {
    await session.supabase.from("event_occurrence_overrides").delete().eq("event_id", eventId)
  }

  revalidateEventSurfaces()
  return { ok: true, eventId }
}

export async function setEventPublished(
  eventId: string,
  isPublished: boolean,
): Promise<ActionResult> {
  const session = await getAdminSession("events.manage")
  if (!session) return UNAUTHORIZED

  const { error } = await session.supabase
    .from("events")
    .update({ is_published: isPublished })
    .eq("id", eventId)

  if (error) return { ok: false, error: describeDbError(error) }

  revalidateEventSurfaces()
  return { ok: true }
}

export async function setEventCancelled(
  eventId: string,
  isCancelled: boolean,
): Promise<ActionResult> {
  const session = await getAdminSession("events.manage")
  if (!session) return UNAUTHORIZED

  const { error } = await session.supabase
    .from("events")
    .update({ is_cancelled: isCancelled })
    .eq("id", eventId)

  if (error) return { ok: false, error: describeDbError(error) }

  revalidateEventSurfaces()
  return { ok: true }
}

export async function deleteEvent(eventId: string): Promise<ActionResult> {
  const session = await getAdminSession("events.manage")
  if (!session) return UNAUTHORIZED

  const { error } = await session.supabase.from("events").delete().eq("id", eventId)
  if (error) return { ok: false, error: describeDbError(error) }

  revalidateEventSurfaces()
  return { ok: true }
}

/** Copies an event (and its lineup) as an unpublished draft. */
export async function duplicateEvent(eventId: string): Promise<ActionResult> {
  const session = await getAdminSession("events.manage")
  if (!session) return UNAUTHORIZED

  const { data: original, error: readError } = await session.supabase
    .from("events")
    .select("*")
    .eq("id", eventId)
    .single()

  if (readError || !original) {
    return { ok: false, error: "Could not find that event." }
  }

  // `is_all_day` is GENERATED ALWAYS AS (start_time IS NULL); Postgres rejects
  // any INSERT that supplies a value for it, so it must be stripped along with
  // the identity/timestamp columns.
  const {
    id: _id,
    created_at: _createdAt,
    updated_at: _updatedAt,
    is_all_day: _isAllDay,
    ...rest
  } = original as Record<string, unknown>

  const { data: copy, error: insertError } = await session.supabase
    .from("events")
    .insert({
      ...rest,
      title: `${String(rest.title)} (copy)`,
      // Copies start as drafts so a duplicate never appears publicly by accident.
      is_published: false,
    })
    .select("id")
    .single()

  if (insertError) return { ok: false, error: describeDbError(insertError) }

  const { data: lineup } = await session.supabase
    .from("event_artists")
    .select("artist_id, sort_order, set_start_time, set_end_time")
    .eq("event_id", eventId)

  if (lineup && lineup.length > 0) {
    await session.supabase
      .from("event_artists")
      .insert(lineup.map((link) => ({ ...link, event_id: copy.id })))
  }

  revalidateEventSurfaces()
  return { ok: true, eventId: copy.id }
}
