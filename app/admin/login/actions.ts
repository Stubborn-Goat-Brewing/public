"use server"

import { cookies, headers } from "next/headers"
import { redirect } from "next/navigation"
import { z } from "zod"
import { createSessionClient } from "@/lib/supabase/session"
import { isStaffEmail, NEXT_COOKIE, safeNext, STAFF_EMAIL_DOMAIN } from "@/lib/admin/sso"
import { canVerifyCode, clearFailedCodes, recordFailedCode, sendSignInCode } from "@/lib/admin/email-code"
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

const emailSchema = z.string().trim().toLowerCase().email("Enter a valid email address.").max(254)
const codeSchema = z.string().trim().regex(/^\d{6,10}$/, "Enter the code from your email.")

/** Emails a sign-in code. The answer is the same whether or not the address belongs to staff. */
export async function requestEmailCode(rawEmail: string): Promise<{ ok?: true; error?: string }> {
  const parsed = emailSchema.safeParse(rawEmail)
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Enter a valid email address." }
  const email = parsed.data
  if (isStaffEmail(email)) return { error: `@${STAFF_EMAIL_DOMAIN} accounts sign in with Google.` }

  const result = await sendSignInCode(email)
  if (result === "rate_limited") return { error: "Too many codes requested. Wait 15 minutes and try again." }
  if (result === "failed") return { error: "We couldn't send a code right now. Please try again." }
  return { ok: true }
}

export async function verifyEmailCode(rawEmail: string, rawCode: string, nextPath: string | null): Promise<LoginResult> {
  const email = emailSchema.safeParse(rawEmail)
  const code = codeSchema.safeParse(rawCode)
  if (!email.success) return { error: "Enter a valid email address." }
  if (!code.success) return { error: code.error.issues[0]?.message ?? "Enter the code from your email." }
  if (isStaffEmail(email.data)) return { error: `@${STAFF_EMAIL_DOMAIN} accounts sign in with Google.` }

  if (!(await canVerifyCode(email.data))) {
    return { error: "Too many wrong codes. Wait 15 minutes, then request a new code." }
  }

  const supabase = await createSessionClient()
  const { error } = await supabase.auth.verifyOtp({ email: email.data, token: code.data, type: "email" })
  if (error) {
    await recordFailedCode(email.data)
    return { error: "That code is wrong or has expired. Check the latest email or request a new code." }
  }

  const { data } = await supabase.rpc("my_staff_profile")
  const profile = data as { is_active: boolean; roles: string[] } | null
  if (!profile || !profile.is_active || profile.roles.length === 0) {
    await supabase.auth.signOut()
    return { error: "This account doesn't have access. Ask a manager to add you." }
  }

  await clearFailedCodes(email.data)
  const next = safeNext(nextPath)
  return { redirect: next === "/admin" || next.startsWith("/admin/") ? next : "/admin" }
}

export async function signOut(): Promise<void> {
  const supabase = await createSessionClient()
  await supabase.auth.signOut()
  redirect("/admin/login")
}
