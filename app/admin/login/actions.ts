"use server"

import { cookies, headers } from "next/headers"
import { redirect } from "next/navigation"
import { createSessionClient } from "@/lib/supabase/session"
import { NEXT_COOKIE, safeNext, STAFF_EMAIL_DOMAIN } from "@/lib/admin/sso"

export interface LoginResult {
  error?: string
  /** Returned on success so the client can navigate; using redirect() inside a
   *  server action throws NEXT_REDIRECT which React swallows inside
   *  startTransition, making the form re-appear instead of navigating. */
  redirect?: string
}

/**
 * v0 preview hosts (*.v0.build) return straight to their own /auth/callback:
 * the v0 redirect proxy reopens the chat at "/" and drops the OAuth code, so
 * the session is never created. Sign-in runs in a top-level tab (see
 * LoginForm), so the PKCE cookie and the callback share one first-party origin.
 */
async function callbackUrl(): Promise<string> {
  const h = await headers()
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? ""
  const proto = h.get("x-forwarded-proto") ?? "https"
  const own = `${proto}://${host}/auth/callback`
  if (host.endsWith(".v0.build")) return own
  return process.env.NEXT_PUBLIC_DEV_SUPABASE_REDIRECT_URL ?? own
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

export async function signOut(): Promise<void> {
  const supabase = await createSessionClient()
  await supabase.auth.signOut()
  redirect("/admin/login")
}
