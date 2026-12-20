import { requireAdmin } from "@/lib/admin/guard"
import { AdminShell } from "@/components/admin/admin-shell"
import { InventoryHeader } from "@/components/admin/inventory/inventory-subnav"
import { SetupCategories, type SetupCategory, type SetupSubcategory } from "@/components/admin/inventory/setup-categories"
import { SetupAreas, type SetupArea } from "@/components/admin/inventory/setup-areas"
import { SetupRoutines, type SetupRoutine } from "@/components/admin/inventory/setup-routines"
import type { RoutineAssignment } from "@/components/admin/inventory/routine-coverage"
import { todayInBarTz, type StaffOption } from "@/lib/inventory/routines"

export const metadata = {
  title: "Inventory Setup | Admin",
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

export default async function InventorySetupPage() {
  const { email, supabase } = await requireAdmin("inventory.manage")

  const [{ data: cats }, { data: subs }, { data: areas }, { data: locations }, { data: products }, { data: itemAreas }] =
    await Promise.all([
      supabase
        .from("inventory_categories")
        .select("id, name, default_kind, default_frequency, is_active")
        .order("name"),
      supabase
        .from("inventory_subcategories")
        .select("id, category_id, name, code, frequency_override, is_active")
        .order("name"),
      supabase
        .from("storage_areas")
        .select("id, location_id, name, area_type, sort_order, is_active")
        .order("sort_order")
        .order("name"),
      supabase.from("locations").select("id, name").order("id"),
      supabase.from("bar_products").select("category_id, subcategory_id"),
      supabase.from("item_storage_areas").select("area_id"),
    ])
  const [{ data: routines }, { data: staff }, { data: assignments }] = await Promise.all([
    supabase
      .from("count_routines")
      .select(
        "id, location_id, name, routine_type, frequency, weekday, month_day, category_ids, include_perishables, include_stations, critical_only, is_active, default_assignee_id",
      )
      .order("sort_order")
      .order("name"),
    supabase.rpc("assignable_staff"),
    supabase
      .from("routine_assignments")
      .select("routine_id, due_on, user_id")
      .gte("due_on", todayInBarTz())
      .order("due_on"),
  ])

  const tally = <K,>(keys: (K | null | undefined)[]) => {
    const m = new Map<K, number>()
    for (const k of keys) if (k != null) m.set(k, (m.get(k) ?? 0) + 1)
    return m
  }
  const byCategory = tally((products ?? []).map((p) => p.category_id as number | null))
  const bySub = tally((products ?? []).map((p) => p.subcategory_id as number | null))
  const byArea = tally((itemAreas ?? []).map((a) => a.area_id as string))

  const categories: SetupCategory[] = (cats ?? []).map((c) => ({
    ...(c as Omit<SetupCategory, "item_count" | "subcategories">),
    item_count: byCategory.get(c.id) ?? 0,
    subcategories: (subs ?? [])
      .filter((s) => s.category_id === c.id)
      .map((s) => ({ ...(s as Omit<SetupSubcategory, "item_count">), item_count: bySub.get(s.id) ?? 0 })),
  }))
  const setupAreas: SetupArea[] = (areas ?? []).map((a) => ({
    ...(a as Omit<SetupArea, "item_count">),
    item_count: byArea.get(a.id) ?? 0,
  }))

  return (
    <AdminShell email={email}>
      <InventoryHeader
        title="Inventory setup"
        description="Categories decide each new item's defaults and how often it's counted. Storage areas set the order counts walk through each site. Routines schedule checks and counts."
      />
      <div className="grid gap-10 xl:grid-cols-2">
        <section aria-labelledby="categories-heading" className="flex flex-col gap-3">
          <div>
            <h2 id="categories-heading" className="text-lg font-semibold text-foreground">
              Categories
            </h2>
            <p className="text-pretty text-sm leading-relaxed text-muted-foreground">
              Turn a category off to hide it from new items without changing items already in it.
            </p>
          </div>
          <SetupCategories categories={categories} />
        </section>
        <section aria-labelledby="areas-heading" className="flex flex-col gap-3">
          <div>
            <h2 id="areas-heading" className="text-lg font-semibold text-foreground">
              Storage areas
            </h2>
            <p className="text-pretty text-sm leading-relaxed text-muted-foreground">
              Count sheets list areas in walk order. Inactive areas stop accepting transfers but keep their history.
            </p>
          </div>
          <SetupAreas locations={(locations ?? []) as { id: number; name: string }[]} areas={setupAreas} />
        </section>
        <section id="routines" aria-labelledby="routines-heading" className="flex scroll-mt-24 flex-col gap-3 xl:col-span-2">
          <div>
            <h2 id="routines-heading" className="text-lg font-semibold text-foreground">
              Routines
            </h2>
            <p className="text-pretty text-sm leading-relaxed text-muted-foreground">
              Scheduled quick checks and counts. Each one shows up on Checklists when it&apos;s due and stays overdue
              until someone finishes it.
            </p>
          </div>
          <SetupRoutines
            locations={(locations ?? []) as { id: number; name: string }[]}
            routines={(routines ?? []) as SetupRoutine[]}
            categories={(cats ?? []).filter((c) => c.is_active).map((c) => ({ id: c.id as number, name: c.name as string }))}
            staff={(staff ?? []) as StaffOption[]}
            assignments={(assignments ?? []) as RoutineAssignment[]}
          />
        </section>
      </div>
    </AdminShell>
  )
}
