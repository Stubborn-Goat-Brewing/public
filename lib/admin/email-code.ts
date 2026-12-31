import "server-only"

import { headers } from "next/headers"
import { Resend } from "resend"
import type { SupabaseClient } from "@supabase/supabase-js"
import { createAdminClient } from "@/lib/supabase/session"
import { isStaffEmail } from "@/lib/admin/sso"

const LOG = "sign_in_code_requests"
const WINDOW_MS = 15 * 60_000
const LIMITS = {
  send: { perEmail: 3, perIp: 10 },
  verify_fail: { perEmail: 5, perIp: 25 },
} as const

type Kind = keyof typeof LIMITS

async function requestIp(): Promise<string | null> {
  const h = await headers()
  const ip = h.get("x-real-ip") ?? h.get("x-forwarded-for")?.split(",")[0]?.trim()
  return ip ? ip.slice(0, 64) : null
}

async function siteOrigin(): Promise<string | null> {
  const h = await headers()
  const host = h.get("x-forwarded-host") ?? h.get("host")
  if (!host) return null
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https")
  return `${proto}://${host}`
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

/** Fails closed: if the log can't be read, treat the caller as over the limit. */
async function overLimit(admin: SupabaseClient, kind: Kind, email: string, ip: string | null): Promise<boolean> {
  const since = new Date(Date.now() - WINDOW_MS).toISOString()
  const count = (column: "email" | "ip", value: string) =>
    admin.from(LOG).select("id", { count: "exact", head: true }).eq("kind", kind).eq(column, value).gte("created_at", since)

  const byEmail = await count("email", email)
  if (byEmail.error || (byEmail.count ?? 0) >= LIMITS[kind].perEmail) return true
  if (!ip) return false
  const byIp = await count("ip", ip)
  return !!byIp.error || (byIp.count ?? 0) >= LIMITS[kind].perIp
}

async function record(admin: SupabaseClient, kind: Kind, email: string, ip: string | null) {
  await admin.from(LOG).insert({ kind, email, ip })
  await admin
    .from(LOG)
    .delete()
    .lt("created_at", new Date(Date.now() - 24 * 60 * 60_000).toISOString())
}

async function sendEmail(to: string, subject: string, html: string, text: string): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY
  const domain = process.env.RESEND_EMAIL_DOMAIN
  if (!apiKey || !domain) {
    console.error("Sign-in email skipped: Resend is not configured.")
    return false
  }
  try {
    const { error } = await new Resend(apiKey).emails.send({
      from: `Stubborn Goat Brewing <no-reply@${domain}>`,
      to,
      subject,
      html,
      text,
    })
    if (error) console.error("Sign-in email failed:", error.message)
    return !error
  } catch (err) {
    console.error("Sign-in email failed:", err instanceof Error ? err.message : err)
    return false
  }
}

function layout(body: string) {
  return `<!doctype html><html><body style="font-family:Arial,sans-serif;color:#1f1f1f;line-height:1.5;max-width:480px">${body}</body></html>`
}

export type SendCodeResult = "sent" | "rate_limited" | "failed"

/**
 * Emails a one-time sign-in code to an active staff member who doesn't have a
 * company Google account. Unknown, deactivated, and company addresses get no
 * email but the same "sent" answer, so the form can't be used to discover who
 * works here.
 */
export async function sendSignInCode(email: string): Promise<SendCodeResult> {
  const admin = createAdminClient()
  const ip = await requestIp()
  if (await overLimit(admin, "send", email, ip)) return "rate_limited"
  await record(admin, "send", email, ip)

  if (isStaffEmail(email)) return "sent"
  const { data: staff } = await admin
    .from("admin_users")
    .select("user_id, is_active")
    .eq("email", email)
    .maybeSingle()
  if (!staff?.is_active) return "sent"

  const { data, error } = await admin.auth.admin.generateLink({ type: "magiclink", email })
  const code = data?.properties?.email_otp
  if (error || !code) {
    console.error("Sign-in code generation failed:", error?.code ?? error?.name, error?.message)
    return "failed"
  }

  const ok = await sendEmail(
    email,
    `Your Stubborn Goat sign-in code: ${code}`,
    layout(`<p style="margin:0 0 16px">Use this code to sign in to Stubborn Goat Brewing:</p>
<p style="margin:0 0 16px;font-size:28px;font-weight:bold;letter-spacing:6px">${escapeHtml(code)}</p>
<p style="margin:0;color:#666;font-size:14px">It works once and expires in about an hour. If you didn't ask for it, you can ignore this email.</p>`),
    `Your Stubborn Goat Brewing sign-in code is ${code}\n\nIt works once and expires in about an hour. If you didn't ask for it, you can ignore this email.`,
  )
  return ok ? "sent" : "failed"
}

export async function canVerifyCode(email: string): Promise<boolean> {
  return !(await overLimit(createAdminClient(), "verify_fail", email, await requestIp()))
}

export async function recordFailedCode(email: string) {
  await record(createAdminClient(), "verify_fail", email, await requestIp())
}

export async function clearFailedCodes(email: string) {
  await createAdminClient().from(LOG).delete().eq("kind", "verify_fail").eq("email", email)
}

/** Invitation for staff who sign in with an emailed code. */
export async function sendStaffInvite(email: string, name: string | null, invitedBy: string | null): Promise<boolean> {
  const origin = await siteOrigin()
  const url = origin ? `${origin}/admin/login?email=${encodeURIComponent(email)}` : null
  const greeting = name ? `Hi ${name},` : "Hi,"
  const who = invitedBy ? `${invitedBy} added you` : "You've been added"

  return sendEmail(
    email,
    "You're invited to Stubborn Goat Brewing",
    layout(`<p style="margin:0 0 16px">${escapeHtml(greeting)}</p>
<p style="margin:0 0 16px">${escapeHtml(who)} to the Stubborn Goat Brewing staff app, where you'll find your counts, checklists, and schedules.</p>
<p style="margin:0 0 16px">To sign in, open the link below and enter this email address. We'll email you a code each time you sign in, so there's no password to remember.</p>
${url ? `<p style="margin:0 0 16px"><a href="${escapeHtml(url)}" style="display:inline-block;background:#1f1f1f;color:#ffffff;padding:10px 18px;border-radius:6px;text-decoration:none">Sign in</a></p>` : ""}`),
    [
      greeting,
      "",
      `${who} to the Stubborn Goat Brewing staff app, where you'll find your counts, checklists, and schedules.`,
      "",
      "To sign in, open the link below and enter this email address. We'll email you a code each time you sign in, so there's no password to remember.",
      ...(url ? ["", url] : []),
    ].join("\n"),
  )
}
