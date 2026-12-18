import Link from "next/link"
import { notFound } from "next/navigation"
import { ChevronLeft } from "lucide-react"
import { requireAdmin } from "@/lib/admin/guard"
import { COUNTS_VIEW, hasAny } from "@/lib/admin/permissions"
import { AdminShell } from "@/components/admin/admin-shell"
import { InventoryHeader } from "@/components/admin/inventory/inventory-subnav"
import { ChecklistRunner, type ChecklistItem } from "@/components/admin/inventory/checklist-runner"
import { DeleteRecordButton } from "@/components/admin/inventory/delete-record-button"
import { describeSchedule, formatDueDate, type CheckStatus, type RoutineSchedule } from "@/lib/inventory/routines"

export const metadata = {
  title: "Checklist | Admin",
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

interface RunRow {
  id: string
  due_on: string
  completed_at: string | null
  completed_by_email: string | null
  skipped_at: string | null
  routine: (RoutineSchedule & { name: string; routine_type: "check" | "count"; location_id: number }) | null
}

export default async function ChecklistRunPage({ params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params
  if (!/^[0-9a-f-]{36}$/i.test(runId)) notFound()
  const { email, supabase, permissions } = await requireAdmin(COUNTS_VIEW)

  const { data: runData } = await supabase
    .from("routine_runs")
    .select(
      "id, due_on, completed_at, completed_by_email, skipped_at, routine:count_routines(name, routine_type, frequency, weekday, month_day, location_id)",
    )
    .eq("id", runId)
    .maybeSingle()
  const run = runData as unknown as RunRow | null
  if (!run?.routine || run.routine.routine_type !== "check" || run.skipped_at) notFound()

  const [{ data: list }, { data: results }, { data: location }] = await Promise.all([
    supabase.rpc("routine_check_list", { p_run_id: runId }),
    supabase.from("routine_check_items").select("product_id, area_id, status, notes").eq("run_id", runId),
    supabase.from("locations").select("name").eq("id", run.routine.location_id).maybeSingle(),
  ])

  const pairs = run.completed_at
    ? ((results ?? []) as { product_id: string; area_id: string | null }[])
    : ((list ?? []) as { product_id: string; area_id: string | null }[])
  const productIds = [...new Set(pairs.map((p) => p.product_id))]
  const areaIds = [...new Set(pairs.map((p) => p.area_id).filter((a): a is string => !!a))]

  const [{ data: products }, { data: areas }] = await Promise.all([
    productIds.length
      ? supabase.from("bar_products").select("id, brand, name, container_size, category").in("id", productIds)
      : Promise.resolve({ data: [] }),
    areaIds.length
      ? supabase.from("storage_areas").select("id, name, sort_order").in("id", areaIds)
      : Promise.resolve({ data: [] }),
  ])
  const productById = new Map((products ?? []).map((p) => [p.id as string, p]))
  const areaById = new Map((areas ?? []).map((a) => [a.id as string, a]))
  const resultByKey = new Map(
    ((results ?? []) as { product_id: string; area_id: string | null; status: CheckStatus; notes: string | null }[]).map(
      (r) => [`${r.product_id}:${r.area_id ?? ""}`, r],
    ),
  )

  const items: ChecklistItem[] = pairs
    .map((p) => {
      const product = productById.get(p.product_id)
      const area = p.area_id ? areaById.get(p.area_id) : null
      const result = resultByKey.get(`${p.product_id}:${p.area_id ?? ""}`)
      return {
        productId: p.product_id,
        areaId: p.area_id,
        label: product ? [product.brand, product.name].filter(Boolean).join(" ") : "Unknown item",
        detail: [product?.container_size, product?.category].filter(Boolean).join(" · "),
        group: area ? area.name : "Site stock",
        groupOrder: area ? (area.sort_order as number) : -1,
        status: result?.status ?? null,
        notes: result?.notes ?? "",
      }
    })
    .sort((a, b) => a.groupOrder - b.groupOrder || a.group.localeCompare(b.group) || a.label.localeCompare(b.label))

  const done = !!run.completed_at
  return (
    <AdminShell email={email}>
      <Link
        href="/admin/inventory/checklists"
        className="mb-3 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ChevronLeft className="size-4" aria-hidden />
        Checklists
      </Link>
      <InventoryHeader
        title={run.routine.name}
        actions={
          hasAny(permissions, "inventory.manage") ? (
            <DeleteRecordButton
              kind="checklist"
              id={run.id}
              description={
                done
                  ? "This checklist and its results will be removed. If it was for the current period, a fresh one will appear on the Checklists screen. This cannot be undone."
                  : "This checklist will be removed and won't come back for this period. The routine keeps its schedule."
              }
            />
          ) : null
        }
        description={
          <>
            {location?.name} · {describeSchedule(run.routine)} · due {formatDueDate(run.due_on)}
            {done
              ? ` · completed ${new Date(run.completed_at!).toLocaleString("en-US", {
                  timeZone: "America/New_York",
                  dateStyle: "medium",
                  timeStyle: "short",
                })} by ${run.completed_by_email ?? "unknown"}`
              : null}
          </>
        }
      />
      {items.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">
          No items match this routine. Check its categories in Setup, or make sure items are stocked at this site.
        </p>
      ) : (
        <ChecklistRunner
          runId={run.id}
          items={items}
          readOnly={done || !hasAny(permissions, "inventory.count")}
        />
      )}
    </AdminShell>
  )
}
