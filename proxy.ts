import { NextResponse, type NextRequest } from "next/server"
import { updateSession } from "@/lib/supabase/middleware"

export async function proxy(request: NextRequest) {
  // When Supabase doesn't accept the requested redirect it falls back to the
  // Site URL, delivering the OAuth code to "/". Hand it to the real callback
  // so the session is created and the user lands in /admin.
  if (request.nextUrl.pathname === "/" && request.nextUrl.searchParams.has("code")) {
    const url = request.nextUrl.clone()
    url.pathname = "/auth/callback"
    return NextResponse.redirect(url)
  }
  return updateSession(request)
}

export const config = {
  /**
   * Scoped to /admin, plus "/" only when it carries an OAuth code. The public
   * site (calendar, menu, home) is anonymous and static-friendly, so running
   * auth middleware there would add a Supabase round trip to every page view.
   */
  matcher: [
    "/admin",
    "/admin/:path*",
    { source: "/", has: [{ type: "query", key: "code" }] },
  ],
}
