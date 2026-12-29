"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { getAdminSession } from "@/lib/admin/guard"
import { hasAny } from "@/lib/admin/permissions"
import { CHECK_STATUSES, ROUTINE_TYPES, describeSchedule } from "@/lib/inventory/routines"
import { notifyDateCovered, notifyRoutineOwner, notifyRunAssigned, notifyUnassigned } from "@/lib/inventory/notifications"
import { FREQUENCIES } from "@/lib/inventory/item-setup"

type Result = { ok: boolean; error?: string; id?: string }

const DENIED: Result = { ok: false, error: "You do not have permission to do that, or your session expired." }
const CHECKLISTS_PATH = "/admin/inventory/checklists"
const SETUP_PATH = "/admin/inventory/setup"

function invalid(error: z.ZodError): Result {
  return { ok: false, error: error.issues[0]?.message ?? "Invalid input." }
}

const checklistSchema = z.object({
  id: z.string().uuid().nullable(),
  name: z.string().trim().min(1, "Enter a name.").max(80),
  checklistType: z.enum(ROUTINE_TYPES),
  categoryIds: z.array(z.number().int().positive()).max(50),
  includePerishables: z.boolean(),
  includeStations: z.boolean(),
  criticalOnly: z.boolean(),
  isActive: z.boolean(),
})

export async function saveChecklist(input: unknown): Promise<Result> {
  const session = await getAdminSession()
  if (!session || !hasAny(session.permissions, "inventory.manage")) return DENIED
  const parsed = checklistSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const v = parsed.data
  const db = session.supabase

  const categoryIds = [...new Set(v.categoryIds)]
  if (categoryIds.length) {
    const { count } = await db.from("inventory_categories").select("id", { count: "exact", head: true }).in("id", categoryIds)
    if (count !== categoryIds.length) return { ok: false, error: "One of those categories no longer exists." }
  }
  const isCheck = v.checklistType === "check"
  const row = {
    name: v.name,
    checklist_type: v.checklistType,
    category_ids: categoryIds,
    include_perishables: isCheck && v.includePerishables,
    include_stations: isCheck && v.includeStations,
    critical_only: isCheck && v.criticalOnly,
    is_active: v.isActive,
  }
  const { data, error } = v.id
    ? await db.from("inventory_checklists").update(row).eq("id", v.id).select("id").single()
    : await db.from("inventory_checklists").insert(row).select("id").single()
  if (error) return { ok: false, error: error.code === "23514" ? "One of the values is out of range." : error.message }
  revalidatePath(SETUP_PATH)
  revalidatePath(CHECKLISTS_PATH)
  revalidatePath("/admin/inventory")
  return { ok: true, id: data.id }
}

export async function deleteChecklist(id: unknown): Promise<Result> {
  const session = await getAdminSession()
  if (!session || !hasAny(session.permissions, "inventory.manage")) return DENIED
  const parsed = z.string().uuid().safeParse(id)
  if (!parsed.success) return invalid(parsed.error)
  const { error } = await session.supabase.from("inventory_checklists").delete().eq("id", parsed.data)
  if (error) {
    return {
      ok: false,
      error:
        error.code === "23503"
          ? "This checklist still has schedules. Delete its schedules first, or turn the checklist off instead."
          : error.message,
    }
  }
  revalidatePath(SETUP_PATH)
  revalidatePath("/admin/inventory")
  return { ok: true }
}

const routineSchema = z
  .object({
    id: z.string().uuid().nullable(),
    locationId: z.number().int().positive(),
    checklistId: z.string().uuid({ message: "Choose a checklist." }),
    frequency: z.enum(FREQUENCIES),
    weekday: z.number().int().min(0).max(6).nullable(),
    monthDay: z.number().int().min(1).max(28).nullable(),
    graceDays: z.number().int().min(0).max(14),
    isActive: z.boolean(),
    defaultAssigneeId: z.string().uuid().nullable(),
    assigneeRoleKey: z.string().trim().min(1).max(64).nullable(),
  })
  .refine((r) => r.frequency !== "weekly" || r.weekday !== null, { message: "Choose a day of the week." })
  .refine((r) => r.frequency !== "monthly" || r.monthDay !== null, { message: "Choose a day of the month." })
  .refine((r) => !(r.defaultAssigneeId && r.assigneeRoleKey), { message: "Assign a person or a role, not both." })

export async function saveRoutine(input: unknown): Promise<Result> {
  const session = await getAdminSession()
  if (!session || !hasAny(session.permissions, "inventory.manage")) return DENIED
  const parsed = routineSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const v = parsed.data
  const db = session.supabase

  const { data: checklist } = await db
    .from("inventory_checklists")
    .select("name, checklist_type, category_ids, include_perishables, include_stations, critical_only, is_active")
    .eq("id", v.checklistId)
    .maybeSingle()
  if (!checklist) return { ok: false, error: "That checklist no longer exists." }
  if (v.assigneeRoleKey) {
    const { data: role } = await db
      .from("staff_roles")
      .select("key")
      .eq("key", v.assigneeRoleKey)
      .eq("is_archived", false)
      .maybeSingle()
    if (!role) return { ok: false, error: "That role no longer exists." }
  }
  const row = {
    checklist_id: v.checklistId,
    name: checklist.name,
    routine_type: checklist.checklist_type,
    category_ids: checklist.category_ids,
    include_perishables: checklist.include_perishables,
    include_stations: checklist.include_stations,
    critical_only: checklist.critical_only,
    frequency: v.frequency,
    weekday: v.frequency === "weekly" ? v.weekday : null,
    month_day: v.frequency === "monthly" ? v.monthDay : null,
    grace_days: v.graceDays,
    is_active: v.isActive,
    default_assignee_id: v.defaultAssigneeId,
    assignee_role_key: v.assigneeRoleKey,
    updated_at: new Date().toISOString(),
  }
  let previousAssignee: string | null = null
  if (v.id) {
    const { data: existing } = await db.from("count_routines").select("default_assignee_id").eq("id", v.id).maybeSingle()
    previousAssignee = existing?.default_assignee_id ?? null
  }
  // A routine stays at its site: its runs and counts are tied to that location.
  const query = v.id
    ? db.from("count_routines").update(row).eq("id", v.id).select("id").single()
    : db.from("count_routines").insert({ ...row, location_id: v.locationId }).select("id").single()
  const { data, error } = await query
  if (error) return { ok: false, error: error.code === "23514" ? "One of the values is out of range." : error.message }
  if (v.defaultAssigneeId && v.defaultAssigneeId !== previousAssignee && v.defaultAssigneeId !== session.userId) {
    await notifyRoutineOwner({
      supabase: db,
      userId: v.defaultAssigneeId,
      routineId: data.id,
      assignedBy: session.email,
      schedule: describeSchedule({ frequency: row.frequency, weekday: row.weekday, month_day: row.month_day }),
    })
  }
  if (previousAssignee && previousAssignee !== v.defaultAssigneeId && previousAssignee !== session.userId) {
    await notifyUnassigned({
      supabase: db,
      userId: previousAssignee,
      routineId: data.id,
      assignedBy: session.email,
      newAssigneeId: v.defaultAssigneeId,
      scope: { kind: "routine" },
    })
  }
  revalidatePath(SETUP_PATH)
  revalidatePath(CHECKLISTS_PATH)
  return { ok: true, id: data.id }
}

export async function assignRun(input: unknown): Promise<Result> {
  const session = await getAdminSession()
  if (!session || !hasAny(session.permissions, "inventory.manage")) return DENIED
  const parsed = z.object({ runId: z.string().uuid(), userId: z.string().uuid().nullable() }).safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const db = session.supabase
  const { runId, userId } = parsed.data
  const { data: before } = await db.from("routine_runs").select("routine_id, due_on, assignee_id").eq("id", runId).maybeSingle()
  const { error } = await db.rpc("assign_routine_run", { p_run_id: runId, p_user_id: userId })
  if (error) return { ok: false, error: error.message }
  if (before && userId && userId !== before.assignee_id && userId !== session.userId) {
    await notifyRunAssigned({
      supabase: db,
      userId,
      routineId: before.routine_id,
      runId,
      dueOn: before.due_on,
      assignedBy: session.email,
    })
  }
  const oldAssignee = before?.assignee_id ?? null
  if (before && oldAssignee && oldAssignee !== userId && oldAssignee !== session.userId) {
    await notifyUnassigned({
      supabase: db,
      userId: oldAssignee,
      routineId: before.routine_id,
      assignedBy: session.email,
      newAssigneeId: userId,
      scope: { kind: "run", runId, dueOn: before.due_on },
    })
  }
  revalidatePath(CHECKLISTS_PATH)
  return { ok: true }
}

export async function setRoutineAssignment(input: unknown): Promise<Result> {
  const session = await getAdminSession()
  if (!session || !hasAny(session.permissions, "inventory.manage")) return DENIED
  const parsed = z
    .object({
      routineId: z.string().uuid(),
      dueOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a valid date."),
      userId: z.string().uuid().nullable(),
    })
    .safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const db = session.supabase
  const { routineId, dueOn, userId } = parsed.data
  const [{ data: before }, { data: routine }] = await Promise.all([
    db.from("routine_assignments").select("user_id").eq("routine_id", routineId).eq("due_on", dueOn).maybeSingle(),
    db.from("count_routines").select("default_assignee_id").eq("id", routineId).maybeSingle(),
  ])
  const { error } = await db.rpc("set_routine_assignment", {
    p_routine_id: routineId,
    p_due_on: dueOn,
    p_user_id: userId,
  })
  if (error) return { ok: false, error: error.message }
  if (userId && userId !== before?.user_id && userId !== session.userId) {
    await notifyDateCovered({ supabase: db, userId, routineId, dueOn, assignedBy: session.email })
  }
  // Whoever would have done that day before: the earlier cover person, or the routine's default.
  const defaultAssignee = routine?.default_assignee_id ?? null
  const previous = before?.user_id ?? defaultAssignee
  const next = userId ?? defaultAssignee
  if (previous && previous !== next && previous !== session.userId) {
    await notifyUnassigned({
      supabase: db,
      userId: previous,
      routineId,
      assignedBy: session.email,
      newAssigneeId: next,
      scope: { kind: "date", dueOn },
    })
  }
  revalidatePath(SETUP_PATH)
  revalidatePath(CHECKLISTS_PATH)
  return { ok: true }
}

export async function deleteRoutine(id: unknown): Promise<Result> {
  const session = await getAdminSession()
  if (!session || !hasAny(session.permissions, "inventory.manage")) return DENIED
  const parsed = z.string().uuid().safeParse(id)
  if (!parsed.success) return invalid(parsed.error)
  const { error } = await session.supabase.from("count_routines").delete().eq("id", parsed.data)
  if (error) return { ok: false, error: error.message }
  revalidatePath(SETUP_PATH)
  revalidatePath(CHECKLISTS_PATH)
  return { ok: true }
}

const checkSchema = z.object({
  runId: z.string().uuid(),
  items: z
    .array(
      z.object({
        productId: z.string().uuid(),
        areaId: z.string().uuid().nullable(),
        status: z.enum(CHECK_STATUSES),
        notes: z.string().trim().max(500).nullable(),
      }),
    )
    .min(1)
    .max(3000),
})

export async function completeCheck(input: unknown): Promise<Result> {
  const session = await getAdminSession()
  if (!session || !hasAny(session.permissions, "inventory.count")) return DENIED
  const parsed = checkSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const { runId, items } = parsed.data
  const issueWithoutNote = items.find((i) => i.status === "issue" && !i.notes)
  if (issueWithoutNote) return { ok: false, error: "Add a note for each item marked Issue." }
  const { error } = await session.supabase.rpc("run_routine_check", {
    p_run_id: runId,
    p_items: items.map((i) => ({ product_id: i.productId, area_id: i.areaId ?? "", status: i.status, notes: i.notes ?? "" })),
  })
  if (error) return { ok: false, error: error.message }
  revalidatePath(CHECKLISTS_PATH)
  revalidatePath(`${CHECKLISTS_PATH}/${runId}`)
  revalidatePath("/admin/inventory")
  return { ok: true }
}

export async function startRoutineCount(input: unknown): Promise<Result> {
  const session = await getAdminSession()
  if (!session || !hasAny(session.permissions, "inventory.count")) return DENIED
  const parsed = z.object({ runId: z.string().uuid(), locationId: z.number().int().positive() }).safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const { data, error } = await session.supabase.rpc("start_count_v2", {
    p_location_id: parsed.data.locationId,
    p_scope: "full",
    p_area_ids: null,
    p_category_ids: null,
    p_routine_run_id: parsed.data.runId,
  })
  if (error) return { ok: false, error: error.message }
  revalidatePath(CHECKLISTS_PATH)
  revalidatePath("/admin/inventory", "layout")
  return { ok: true, id: data as string }
}

export async function startChecklistCount(input: unknown): Promise<Result> {
  const session = await getAdminSession()
  if (!session || !hasAny(session.permissions, "inventory.count")) return DENIED
  const parsed = z
    .object({ checklistId: z.string().uuid(), locationId: z.number().int().positive() })
    .safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const { data, error } = await session.supabase.rpc("start_checklist_count", {
    p_location_id: parsed.data.locationId,
    p_checklist_id: parsed.data.checklistId,
  })
  if (error) return { ok: false, error: error.message }
  revalidatePath(CHECKLISTS_PATH)
  revalidatePath("/admin/inventory", "layout")
  return { ok: true, id: data as string }
}

export async function skipChecklistRun(input: unknown): Promise<Result> {
  const session = await getAdminSession()
  if (!session || !hasAny(session.permissions, "inventory.manage")) return DENIED
  const parsed = z
    .object({
      runId: z.string().uuid(),
      reason: z.string().trim().min(3, "Add a reason for skipping.").max(300, "Keep the reason under 300 characters."),
    })
    .safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const { error } = await session.supabase.rpc("skip_routine_run", {
    p_run_id: parsed.data.runId,
    p_reason: parsed.data.reason,
  })
  if (error) return { ok: false, error: error.message }
  revalidatePath(CHECKLISTS_PATH)
  revalidatePath("/admin/inventory")
  return { ok: true }
}

export async function deleteChecklistRun(runId: unknown): Promise<Result> {
  const session = await getAdminSession()
  if (!session || !hasAny(session.permissions, "inventory.manage")) return DENIED
  const parsed = z.string().uuid().safeParse(runId)
  if (!parsed.success) return invalid(parsed.error)
  const { error } = await session.supabase.rpc("delete_routine_run", { p_run_id: parsed.data })
  if (error) return { ok: false, error: error.message }
  revalidatePath(CHECKLISTS_PATH)
  revalidatePath("/admin/inventory")
  return { ok: true }
}
