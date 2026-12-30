"use client"

import { useCallback, useEffect, useRef, useState, useTransition } from "react"
import { useSearchParams } from "next/navigation"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { claimPreviewHandoff, requestEmailCode, startGoogleSignIn, verifyEmailCode } from "./actions"

function EmailCodeForm({ next, initialEmail }: { next: string; initialEmail: string }) {
  const [email, setEmail] = useState(initialEmail)
  const [code, setCode] = useState("")
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  function sendCode(e?: React.FormEvent) {
    e?.preventDefault()
    setError(null)
    setNotice(null)
    startTransition(async () => {
      const result = await requestEmailCode(email)
      if (result.error) {
        setError(result.error)
        return
      }
      setSentTo(email.trim().toLowerCase())
      setCode("")
      setNotice(sentTo ? "We sent a new code." : null)
    })
  }

  function verify(e: React.FormEvent) {
    e.preventDefault()
    if (!sentTo) return
    setError(null)
    startTransition(async () => {
      const result = await verifyEmailCode(sentTo, code, next)
      if (result.error || !result.redirect) {
        setError(result.error ?? "Could not sign in.")
        return
      }
      window.location.href = result.redirect
    })
  }

  if (sentTo) {
    return (
      <form onSubmit={verify} className="flex flex-col gap-3">
        <p className="text-sm leading-relaxed text-muted-foreground">
          {"If "}
          <span className="font-medium text-foreground">{sentTo}</span>
          {" has access, we emailed it a sign-in code. Enter it below."}
        </p>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="login-code">Code</Label>
          <Input
            id="login-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={10}
            required
            autoFocus
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            className="font-mono text-lg tracking-widest"
          />
        </div>
        <Button type="submit" className="w-full" disabled={pending || code.length < 6}>
          {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
          Sign in
        </Button>
        <div className="flex justify-between gap-2 text-sm">
          <button
            type="button"
            className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            onClick={() => {
              setSentTo(null)
              setError(null)
              setNotice(null)
            }}
          >
            Use a different email
          </button>
          <button
            type="button"
            className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline disabled:opacity-50"
            disabled={pending}
            onClick={() => sendCode()}
          >
            Send a new code
          </button>
        </div>
        {notice ? (
          <p role="status" className="text-sm text-muted-foreground">
            {notice}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </form>
    )
  }

  return (
    <form onSubmit={sendCode} className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="login-email">Email</Label>
        <Input
          id="login-email"
          type="email"
          autoComplete="email"
          required
          maxLength={254}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </div>
      <Button type="submit" variant="secondary" className="w-full" disabled={pending}>
        {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
        Email me a sign-in code
      </Button>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </form>
  )
}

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

  const [inFrame, setInFrame] = useState(false)
  const autoStart = searchParams.get("sso") === "1"
  const handoffNonce = searchParams.get("handoff")
  const handoffDone = handoffNonce === "done"
  const autoStarted = useRef(false)
  const pollTimer = useRef<ReturnType<typeof setInterval> | null>(null)

  useEffect(() => () => {
    if (pollTimer.current) clearInterval(pollTimer.current)
  }, [])

  const waitForHandoff = useCallback(
    (nonce: string) => {
      if (pollTimer.current) clearInterval(pollTimer.current)
      const deadline = Date.now() + 5 * 60_000
      let inFlight = false
      pollTimer.current = setInterval(async () => {
        if (inFlight) return
        if (Date.now() > deadline) {
          if (pollTimer.current) clearInterval(pollTimer.current)
          setInFrame(false)
          setError("Sign-in timed out. Please try again.")
          return
        }
        inFlight = true
        try {
          const result = await claimPreviewHandoff(nonce, next)
          if (result.error || result.redirect) {
            if (pollTimer.current) clearInterval(pollTimer.current)
            if (result.error) {
              setInFrame(false)
              setError(result.error)
            } else if (result.redirect) {
              window.location.href = result.redirect
            }
          }
        } finally {
          inFlight = false
        }
      }, 2000)
    },
    [next],
  )

  const handleGoogle = useCallback(() => {
    // Inside an iframe (the v0 preview) Google refuses to be framed and the
    // iframe's cookies are separate from a normal tab, so run sign-in in a
    // top-level tab and, in dev, pick the session back up here via a nonce.
    if (window.self !== window.top) {
      const nonce = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
        b.toString(16).padStart(2, "0"),
      ).join("")
      const url = new URL("/admin/login", window.location.origin)
      url.searchParams.set("next", next)
      url.searchParams.set("sso", "1")
      url.searchParams.set("handoff", nonce)
      window.open(url.toString(), "_blank", "noopener")
      setError(null)
      setInFrame(true)
      if (process.env.NODE_ENV === "development") waitForHandoff(nonce)
      return
    }

    setError(null)
    startTransition(async () => {
      const nonce = handoffNonce && handoffNonce !== "done" ? handoffNonce : null
      const result = await startGoogleSignIn(next, window.location.origin, nonce)
      if (result.error || !result.redirect) {
        setError(result.error ?? "Could not start Google sign-in.")
        return
      }
      window.location.href = result.redirect
    })
  }, [next, handoffNonce, waitForHandoff])

  useEffect(() => {
    if (autoStart && !autoStarted.current && window.self === window.top) {
      autoStarted.current = true
      handleGoogle()
    }
  }, [autoStart, handleGoogle])

  return (
    <Card>
      <CardContent className="flex flex-col gap-4 pt-6">
        <Button type="button" variant="outline" className="w-full" onClick={handleGoogle} disabled={isPending}>
          {isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <GoogleMark />}
          Sign in with company Google
        </Button>


        {inFrame && (
          <p role="status" className="flex items-center gap-2 text-sm leading-relaxed text-muted-foreground">
            <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
            {"Finish signing in with Google in the new tab. This preview signs in automatically when you're done."}
          </p>
        )}

        {handoffDone && (
          <p role="status" className="text-sm leading-relaxed text-muted-foreground">
            {"You're signed in. Close this tab and go back to the v0 preview."}
          </p>
        )}

        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}

        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <span className="h-px flex-1 bg-border" aria-hidden="true" />
          {"No company Google account?"}
          <span className="h-px flex-1 bg-border" aria-hidden="true" />
        </div>

        <EmailCodeForm next={next} initialEmail={searchParams.get("email") ?? ""} />
      </CardContent>
    </Card>
  )
}
