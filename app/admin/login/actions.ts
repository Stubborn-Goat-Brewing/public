"use server"

import { cookies, headers } from "next/headers"
import { redirect } from "next/navigation"
import { createSessionClient } from "@/lib/supabase/session"
import { NEXT_COOKIE, safeNext, STAFF_EMAIL_DOMAIN } from "@/lib/admin/sso"
import { HANDOFF_COOKIE, isHandoffNonce, PREVIEW_HANDOFF_ENABLED, takeHandoff } from "@/lib/admin/preview-handoff"

export interface LoginResult {
  error?: string
  /** Returned on success so the client can navigate; using redirect() inside a
   *  server action throws NEXT_REDIRECT which React swallows inside
   *  startTransition, making the form re-appear instead of navigating. */
  redirect?: string
}

const PREVIEW_ORIGIN = /^https:\/\/[a-z0-9-]+\.v0\.build$/

/**
 * The v0 preview proxy hides the *.v0.build host from the server, so the
 * browser reports its own origin. Only v0 preview origins are honored (and
 * Supabase still checks its redirect allowlist); everything else keeps the
 * server-derived callback. Preview sign-in must return to its own
 * /auth/callback: the v0 redirect proxy reopens the chat and drops the code.
 */
async function callbackUrl(clientOrigin: string | null): Promise<string> {
  if (clientOrigin && PREVIEW_ORIGIN.test(clientOrigin)) return `${clientOrigin}/auth/callback`

  const h = await headers()
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? ""
  const proto = h.get("x-forwarded-proto") ?? "https"
  const own = `${proto}://${host}/auth/callback`
  if (host.endsWith(".v0.build")) return own
  // Real Vercel deployments (production and branch previews) must return to
  // themselves; the v0 redirect proxy would drop the code.
  if (process.env.VERCEL_ENV === "production" || process.env.VERCEL_ENV === "preview") return own
  return process.env.NEXT_PUBLIC_DEV_SUPABASE_REDIRECT_URL ?? own
}

/**
 * Starts Google sign-in and returns the Google URL to send the browser to.
 *
 * Runs on the server so the PKCE verifier is stored in the session cookie the
 * callback route reads. `hd` makes Google show only Workspace accounts for
 * our domain; it is a hint, so /auth/callback re-checks the domain.
 */
export async function startGoogleSignIn(
  nextPath: string | null,
  clientOrigin: string | null = null,
  handoffNonce: string | null = null,
): Promise<LoginResult> {
  const cookieStore = await cookies()
  const shortLived = { httpOnly: true, secure: true, sameSite: "none" as const, path: "/", maxAge: 600 }
  cookieStore.set(NEXT_COOKIE, safeNext(nextPath), shortLived)

  if (PREVIEW_HANDOFF_ENABLED && isHandoffNonce(handoffNonce)) {
    cookieStore.set(HANDOFF_COOKIE, handoffNonce, shortLived)
  } else {
    cookieStore.delete(HANDOFF_COOKIE)
  }

  const supabase = await createSessionClient()
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: await callbackUrl(clientOrigin),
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
 * Called repeatedly by the embedded preview panel while sign-in runs in
 * another tab. Returns `{ redirect }` once that tab has verified the staff
 * member, after installing the session in this (iframe) cookie jar.
 */
export async function claimPreviewHandoff(nonce: string, nextPath: string | null): Promise<LoginResult> {
  if (!PREVIEW_HANDOFF_ENABLED || !isHandoffNonce(nonce)) return {}

  const entry = takeHandoff(nonce)
  if (!entry) return {}

  const supabase = await createSessionClient()
  const { error } = await supabase.auth.setSession({
    access_token: entry.accessToken,
    refresh_token: entry.refreshToken,
  })
  if (error) {
    console.error("Preview sign-in handoff failed:", error.code ?? error.name, error.message)
    return { error: "Couldn't finish signing in to the preview. Please try again." }
  }

  const next = safeNext(nextPath)
  return { redirect: next === "/admin" || next.startsWith("/admin/") ? next : "/admin" }
}

export async function signOut(): Promise<void> {
  const supabase = await createSessionClient()
  await supabase.auth.signOut()
  redirect("/admin/login")
}
