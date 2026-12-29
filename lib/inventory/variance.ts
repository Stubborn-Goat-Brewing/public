import "server-only"

import type { SupabaseClient } from "@supabase/supabase-js"
import type { VarianceRow } from "@/components/admin/inventory/variance-report"

const NUMERIC_FIELDS = ["counted", "expected", "variance", "absorbed", "received", "losses", "transfers", "pending"] as const

export async function loadVarianceReport(supabase: SupabaseClient, countId: string): Promise<VarianceRow[] | null> {
  const { data, error } = await supabase.rpc("count_variance_report", { p_count_id: countId })
  if (error) {
    console.error("Variance report failed:", error.message)
    return null
  }
  return ((data ?? []) as VarianceRow[]).map((row) => {
    const out = { ...row }
    for (const field of NUMERIC_FIELDS) out[field] = Number(row[field] ?? 0)
    return out
  })
}
