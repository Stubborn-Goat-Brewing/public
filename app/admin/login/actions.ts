"use server"

import { cookies, headers } from "next/headers"
import { redirect } from "next/navigation"
import { createSessionClient } from "@/lib/supabase/session"
import { isStaffEmail, NEXT_COOKIE, safeNext, STAFF_EMAIL_DOMAIN } from "@/lib/admin/sso"

export interface LoginResult {
  error?: string
  /** Returned on success so the client can navigate; using redirect() inside a
   *  server action throws NEXT_REDIRECT which React swallows inside
   *  startTransition, making the form re-appear instead of navigating. */
  redirect?: string
}

async function callbackUrl(): Promise<string> {
  if (process.env.NEXT_PUBLIC_DEV_SUPABASE_REDIRECT_URL) return process.env.NEXT_PUBLIC_DEV_SUPABASE_REDIRECT_URL
  const h = await headers()
  const host = h.get("x-forwarded-host") ?? h.get("host")
  const proto = h.get("x-forwarded-proto") ?? "https"
  return `${proto}://${host}/auth/callback`
}

/**
 * Starts Google sign-in and returns the Google URL to send the browser to.
 *
 * Runs on the server so the PKCE verifier is stored in the session cookie the
 * callback route reads. `hd` makes Google show only Workspace accounts for
 * our domain; it is a hint, so /auth/callback re-checks the domain.
 */
export async function startGoogleSignIn(nextPath: string | null): Promise<LoginResult> {
  const cookieStore = await cookies()
  cookieStore.set(NEXT_COOKIE, safeNext(nextPath), {
    httpOnly: true,
    secure: true,
    sameSite: "none",
    path: "/",
    maxAge: 600,
  })

  const supabase = await createSessionClient()
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: await callbackUrl(),
      skipBrowserRedirect: true,
      queryParams: { hd: STAFF_EMAIL_DOMAIN, prompt: "select_account" },
    },
  })

  if (error || !data.url) {
    console.error("Google SSO start failed:", error?.code ?? error?.name, error?.message)
    if (error?.message?.toLowerCase().includes("provider is not enabled")) {
      return { error: "Google sign-in isn't turned on yet. Ask a system admin to finish setup." }
    }
    return { error: "Could not start Google sign-in. Please try again." }
  }

  return { redirect: data.url }
}

/**
 * Signs an admin in with email + password.
 *
 * Runs as a server action rather than calling Supabase from the browser so the
 * raw auth error never reaches the client (generic copy alone is not enough -
 * a browser-side call leaves the real reason in the network response, which
 * enables account enumeration). Detail is logged server-side instead.
 */
export async function signInWithPassword(formData: FormData): Promise<LoginResult> {
  const email = String(formData.get("email") ?? "").trim()
  const password = String(formData.get("password") ?? "")
  const next = safeNext(formData.get("next") as string | null)

  if (!email || !password) {
    return { error: "Enter your email and password." }
  }
  if (!isStaffEmail(email)) {
    return { error: `Use your @${STAFF_EMAIL_DOMAIN} account.` }
  }

  const supabase = await createSessionClient()
  const { data, error } = await supabase.auth.signInWithPassword({ email, password })

  if (error) {
    console.log("[v0] admin sign-in failed:", error.code ?? error.name, error.message)

    // Genericize the credential/existence signal, but pass through states the
    // user must actually act on - collapsing everything into "invalid
    // credentials" makes an unconfirmed email look like a wrong password.
    if (error.code === "email_not_confirmed") {
      return { error: "This account's email is not confirmed yet." }
    }
    if (error.code === "over_request_rate_limit" || error.status === 429) {
      return { error: "Too many attempts. Wait a minute and try again." }
    }
    if (error.code === "invalid_credentials" || error.status === 400) {
      return { error: "Invalid email or password." }
    }
    return { error: "Something went wrong signing in. Please try again." }
  }

  // Authenticated - but is this user actually an admin?
  const { data: adminRow } = await supabase
    .from("admin_users")
    .select("user_id")
    .eq("user_id", data.user.id)
    .maybeSingle()

  if (!adminRow) {
    await supabase.auth.signOut()
    return { error: "This account does not have admin access." }
  }

  return { redirect: next }
}

export async function signOut(): Promise<void> {
  const supabase = await createSessionClient()
  await supabase.auth.signOut()
  redirect("/admin/login")
}
