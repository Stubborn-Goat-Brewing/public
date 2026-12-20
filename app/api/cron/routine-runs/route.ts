import { timingSafeEqual } from "node:crypto"
import { createAdminClient } from "@/lib/supabase/session"
import { notifyRunReady } from "@/lib/inventory/notifications"

export const dynamic = "force-dynamic"
export const maxDuration = 60

interface NewRun {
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

export async function GET(request: Request) {
  if (!isAuthorized(request)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 })
  }

  const supabase = createAdminClient()
  const { data, error } = await supabase.rpc("cron_create_routine_runs")
  if (error) {
    console.error("Routine cron failed:", error.message)
    return Response.json({ error: "Could not create checklists" }, { status: 500 })
  }

  const runs = (data ?? []) as NewRun[]
  const assigned = runs.filter((r) => r.assignee_email)
  await Promise.all(
    assigned.map((r) =>
      notifyRunReady({
        runId: r.run_id,
        dueOn: r.due_on,
        routineName: r.routine_name,
        locationName: r.location_name,
        email: r.assignee_email!,
        displayName: r.assignee_name,
      }),
    ),
  )

  return Response.json({ created: runs.length, emailed: assigned.length })
}
