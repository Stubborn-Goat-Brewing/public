import { NextResponse, type NextRequest } from "next/server"
import { cookies } from "next/headers"
import { createAdminClient, createSessionClient } from "@/lib/supabase/session"
import { hasWorkspaceGoogleIdentity, NEXT_COOKIE, safeNext } from "@/lib/admin/sso"
import { HANDOFF_COOKIE, isHandoffNonce, PREVIEW_HANDOFF_ENABLED, putHandoff } from "@/lib/admin/preview-handoff"

function toLogin(request: NextRequest, error: string) {
  const url = new URL("/admin/login", request.url)
  url.searchParams.set("error", error)
  return NextResponse.redirect(url)
}

/**
 * Completes Google sign-in: exchanges the OAuth code for a session, then lets
 * the user in only if they used a stubborngoatbrewing.com Workspace account
 * AND have an active staff record. Everyone else is signed out here, before
 * any admin page renders.
 */
export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code")
  if (!code) return toLogin(request, "sso_failed")

  const cookieStore = await cookies()
  const requested = safeNext(cookieStore.get(NEXT_COOKIE)?.value)
  const next = requested === "/admin" || requested.startsWith("/admin/") ? requested : "/admin"
  cookieStore.delete(NEXT_COOKIE)

  const supabase = await createSessionClient()
  const {
    data: { session },
    error,
  } = await supabase.auth.exchangeCodeForSession(code)
  if (error) {
    console.error("Google SSO code exchange failed:", error.code ?? error.name, error.message)
    return toLogin(request, "sso_failed")
  }

  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return toLogin(request, "sso_failed")

  if (!hasWorkspaceGoogleIdentity(user)) {
    await supabase.auth.signOut()

    // Supabase creates an account for any Google user that completes the
    // consent screen. Remove ones that belong to nobody on staff so outside
    // accounts don't accumulate in Auth.
    const admin = createAdminClient()
    const { data: staff } = await admin.from("admin_users").select("user_id").eq("user_id", user.id).maybeSingle()
    const onlyGoogle = (user.identities ?? []).every((i) => i.provider === "google")
    if (!staff && onlyGoogle) await admin.auth.admin.deleteUser(user.id).catch(() => {})

    return toLogin(request, "wrong_domain")
  }

  const { data: profile } = await supabase.rpc("my_staff_profile")
  const row = profile as { is_active: boolean; roles: string[] } | null
  if (!row || !row.is_active || row.roles.length === 0) {
    await supabase.auth.signOut()
    return toLogin(request, "not_authorized")
  }

  const handoffNonce = cookieStore.get(HANDOFF_COOKIE)?.value
  cookieStore.delete(HANDOFF_COOKIE)
  if (PREVIEW_HANDOFF_ENABLED && isHandoffNonce(handoffNonce) && session) {
    putHandoff(handoffNonce, session.access_token, session.refresh_token)
    // Drop this tab's copy without revoking it: the panel now owns the
    // session, and two jars rotating one refresh token would sign both out.
    for (const { name } of cookieStore.getAll()) {
      if (name.startsWith("sb-") && name.includes("-auth-token")) cookieStore.delete(name)
    }
    const done = new URL("/admin/login", request.url)
    done.searchParams.set("handoff", "done")
    return NextResponse.redirect(done)
  }

  return NextResponse.redirect(new URL(next, request.url))
}
