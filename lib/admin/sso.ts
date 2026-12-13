import type { User } from "@supabase/supabase-js"

/** The Google Workspace domain allowed into the admin portal. */
export const STAFF_EMAIL_DOMAIN = "stubborngoatbrewing.com"

export const NEXT_COOKIE = "sg_admin_next"

export function isStaffEmail(email: string | null | undefined): boolean {
  return !!email && email.trim().toLowerCase().endsWith(`@${STAFF_EMAIL_DOMAIN}`)
}

/** Only allow relative in-app paths, so `next` cannot be used as an open redirect. */
export function safeNext(next: string | null | undefined): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return "/admin"
  return next
}

/**
 * True when the user signed in with a Google account that belongs to the
 * Stubborn Goat Workspace.
 *
 * Reads the Google identity record, which Supabase writes from Google's ID
 * token, rather than `user_metadata`, which users can edit themselves. The
 * `hd` (hosted domain) claim is only present for Workspace accounts, so a
 * personal Google account registered with a company address is rejected too.
 */
export function hasWorkspaceGoogleIdentity(user: User): boolean {
  const identity = user.identities?.find((i) => i.provider === "google")
  if (!identity) return false

  const data = (identity.identity_data ?? {}) as {
    email?: string
    email_verified?: boolean
    custom_claims?: { hd?: string }
  }

  return (
    data.custom_claims?.hd?.toLowerCase() === STAFF_EMAIL_DOMAIN &&
    data.email_verified === true &&
    isStaffEmail(data.email) &&
    isStaffEmail(user.email)
  )
}
