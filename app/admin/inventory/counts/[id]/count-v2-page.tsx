import type { requireAdmin } from "@/lib/admin/guard"
import { CountSheetV2, type CountLineV2, type CountV2 } from "@/components/admin/inventory/count-sheet-v2"
import { isBaseUnit, type CountEntry, type CountMethod } from "@/lib/inventory/units"
import { loadVarianceReport } from "@/lib/inventory/variance"

interface UnitRow {
  id: string
  name: string
  factor: number
  tare_weight: number | null
  full_weight: number | null
  weight_unit: string | null
}

interface LineRow {
  id: string
  product_id: string
  sku: string
  brand: string
  product_name: string
  area_id: string | null
  qty_base: number | null
  entry: CountEntry | null
  method: string | null
  version: number
  counted_by_email: string | null
  expected_qty: number | null
  flag: "variance" | "not_counted" | null
  storage_areas: { name: string } | { name: string }[] | null
  products: {
    base_unit: string
    count_method: string
    count_unit_id: string | null
    barcode: string | null
    category_id: number | null
    item_units: UnitRow[]
  } | null
}

const COUNT_METHODS = ["units", "packs", "partial", "keg", "weight", "volume"] as const

export async function CountV2Page({
  supabase,
  countId,
  count,
  updatedAt,
  viewerEmail,
  canAdjust,
}: {
  supabase: Awaited<ReturnType<typeof requireAdmin>>["supabase"]
  countId: string
  count: CountV2
  updatedAt: string
  viewerEmail: string
  canAdjust: boolean
}) {
  const [{ data: lines, error }, { data: categories }, report] = await Promise.all([
    supabase
      .from("inventory_count_lines")
      .select(
        "id, product_id, sku, brand, product_name, area_id, qty_base, entry, method, version, counted_by_email, expected_qty, flag, storage_areas(name), products!inventory_count_lines_product_id_fkey(base_unit, count_method, count_unit_id, barcode, category_id, item_units!item_units_product_id_fkey(id, name, factor, tare_weight, full_weight, weight_unit))",
      )
      .eq("count_id", countId)
      .order("sort_order"),
    supabase.from("inventory_categories").select("id, name").order("name"),
    count.status === "submitted" ? loadVarianceReport(supabase, countId) : Promise.resolve(null),
  ])

  if (error) {
    return (
      <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
        Could not load this count: {error.message}
      </p>
    )
  }

  const sheetLines: CountLineV2[] = ((lines ?? []) as unknown as LineRow[]).map((l) => {
    const product = l.products
    const units = (product?.item_units ?? []).map((u) => ({
      name: u.name,
      factor: Number(u.factor),
      tareWeight: u.tare_weight === null ? null : Number(u.tare_weight),
      fullWeight: u.full_weight === null ? null : Number(u.full_weight),
      weightUnit: u.weight_unit && isBaseUnit(u.weight_unit) ? u.weight_unit : null,
    }))
    const rawMethod = l.method ?? product?.count_method ?? "units"
    const method = (COUNT_METHODS as readonly string[]).includes(rawMethod) ? (rawMethod as CountMethod) : "units"
    const area = Array.isArray(l.storage_areas) ? l.storage_areas[0] : l.storage_areas
    return {
      id: l.id,
      product_id: l.product_id,
      name: l.product_name,
      brand: l.brand,
      sku: l.sku,
      barcode: product?.barcode ?? null,
      category_id: product?.category_id ?? null,
      area_name: area?.name ?? "No area assigned",
      qty_base: l.qty_base === null ? null : Number(l.qty_base),
      entry: l.entry,
      version: l.version,
      counted_by_email: l.counted_by_email,
      expected_qty: l.expected_qty === null ? null : Number(l.expected_qty),
      flag: l.flag,
      item: {
        baseUnit: product && isBaseUnit(product.base_unit) ? product.base_unit : "each",
        units,
        method,
        countUnitName: product?.item_units.find((u) => u.id === product.count_unit_id)?.name ?? null,
      },
    }
  })

  return (
    <CountSheetV2
      key={`${count.status}-${updatedAt}`}
      count={count}
      lines={sheetLines}
      categories={(categories ?? []) as { id: number; name: string }[]}
      canAdjust={canAdjust}
      viewerEmail={viewerEmail}
      report={report}
    />
  )
}
