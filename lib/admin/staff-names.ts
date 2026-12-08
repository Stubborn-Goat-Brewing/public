import type { SupabaseClient } from "@supabase/supabase-js"

export type StaffNameResolver = (email: string | null | undefined) => string | null

/**
 * Looks up profile names for the given staff emails in one round trip and
 * returns a resolver that prefers the profile name, falling back to the
 * email when the profile name is blank or the person isn't on staff.
 */
export async function loadStaffNames(
  supabase: SupabaseClient,
  emails: Iterable<string | null | undefined>,
): Promise<StaffNameResolver> {
  const unique = [...new Set([...emails].filter((e): e is string => !!e?.trim()).map((e) => e.trim().toLowerCase()))]
  const names = new Map<string, string>()

  if (unique.length > 0) {
    const { data } = await supabase.rpc("staff_display_names", { p_emails: unique })
    for (const row of (data ?? []) as { email: string; display_name: string | null }[]) {
      if (row.display_name?.trim()) names.set(row.email.toLowerCase(), row.display_name.trim())
    }
  }

  return (email) => {
    if (!email) return null
    return names.get(email.trim().toLowerCase()) ?? email
  }
}
