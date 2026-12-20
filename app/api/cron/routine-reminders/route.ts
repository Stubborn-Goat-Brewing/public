import { timingSafeEqual } from "node:crypto"
import { createAdminClient } from "@/lib/supabase/session"
import { notifyRunReminder } from "@/lib/inventory/notifications"

export const dynamic = "force-dynamic"
export const maxDuration = 60

interface OpenRun {
  run_id: string
  due_on: string
  routine_name: string
  location_name: string | null
  assignee_email: string | null
  assignee_name: string | null
}

function isAuthorized(request: Request) {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  const expected = Buffer.from(`Bearer ${secret}`)
  const actual = Buffer.from(request.headers.get("authorization") ?? "")
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

function todayInEastern() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date())
}

export async function GET(request: Request) {
  if (!isAuthorized(request)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 })
  }

  const supabase = createAdminClient()
  const { data, error } = await supabase.rpc("cron_routine_reminders")
  if (error) {
    console.error("Reminder cron failed:", error.message)
    return Response.json({ error: "Could not send reminders" }, { status: 500 })
  }

  const runs = (data ?? []) as OpenRun[]
  const today = todayInEastern()
  await Promise.all(
    runs.map((r) =>
      notifyRunReminder({
        runId: r.run_id,
        dueOn: r.due_on,
        today,
        routineName: r.routine_name,
        locationName: r.location_name,
        email: r.assignee_email,
        displayName: r.assignee_name,
      }),
    ),
  )

  return Response.json({ reminded: runs.length })
}
