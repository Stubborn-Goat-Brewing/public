"use client"

import { useState, useTransition } from "react"
import { useSearchParams } from "next/navigation"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { startGoogleSignIn } from "./actions"

const CALLBACK_ERRORS: Record<string, string> = {
  not_authorized: "This account does not have admin access. Ask a system admin to add you.",
  wrong_domain: "Sign in with your @stubborngoatbrewing.com Google Workspace account.",
  sso_failed: "Google sign-in didn't complete. Please try again.",
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden="true">
      <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.8z" />
      <path fill="#34A853" d="M12 24c3.2 0 6-1.1 7.9-2.9l-3.9-3c-1.1.7-2.4 1.2-4 1.2-3.1 0-5.7-2.1-6.7-4.9h-4v3.1A12 12 0 0 0 12 24z" />
      <path fill="#FBBC05" d="M5.3 14.4a7.2 7.2 0 0 1 0-4.7V6.6h-4a12 12 0 0 0 0 10.8l4-3z" />
      <path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.6l4 3.1C6.3 6.9 8.9 4.8 12 4.8z" />
    </svg>
  )
}

export function LoginForm() {
  const searchParams = useSearchParams()
  const next = searchParams.get("next") ?? "/admin"

  const [error, setError] = useState<string | null>(CALLBACK_ERRORS[searchParams.get("error") ?? ""] ?? null)
  const [isPending, startTransition] = useTransition()

  function handleGoogle() {
    setError(null)
    startTransition(async () => {
      const result = await startGoogleSignIn(next)
      if (result.error || !result.redirect) {
        setError(result.error ?? "Could not start Google sign-in.")
        return
      }
      // Google refuses to render its sign-in page inside an iframe, so break
      // out of embeds (like the v0 preview) instead of navigating the frame.
      if (window.self !== window.top) {
        window.open(result.redirect, "_blank", "noopener")
      } else {
        window.location.href = result.redirect
      }
    })
  }

  return (
    <Card>
      <CardContent className="flex flex-col gap-4 pt-6">
        <Button type="button" variant="outline" className="w-full" onClick={handleGoogle} disabled={isPending}>
          {isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <GoogleMark />}
          Sign in with Google
        </Button>
        <p className="text-center text-xs leading-relaxed text-muted-foreground">
          Use your @stubborngoatbrewing.com Workspace account.
        </p>

        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </CardContent>
    </Card>
  )
}
