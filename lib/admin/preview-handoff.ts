/**
 * Dev-only bridge that lets the embedded v0 preview panel pick up a Google
 * sign-in completed in a separate browser tab.
 *
 * Google cannot run inside an iframe, and the browser keeps the panel's
 * cookies separate from a top-level tab. So the panel opens a tab with a
 * random nonce; after /auth/callback verifies the staff member there, it
 * parks the session under that nonce; the panel polls with the same nonce and
 * installs the session in its own cookie jar. Entries are single-use, expire
 * after a few minutes, and live only in this dev server's memory.
 *
 * Disabled outside `next dev`, so production never accepts a handoff.
 */

export const PREVIEW_HANDOFF_ENABLED = process.env.NODE_ENV === "development"
export const HANDOFF_COOKIE = "sg_preview_handoff"

const TTL_MS = 5 * 60_000
const NONCE_PATTERN = /^[a-f0-9]{64}$/

interface HandoffEntry {
  accessToken: string
  refreshToken: string
  expiresAt: number
}

const globalStore = globalThis as typeof globalThis & { __sgPreviewHandoff?: Map<string, HandoffEntry> }
const store = (globalStore.__sgPreviewHandoff ??= new Map())

export function isHandoffNonce(value: unknown): value is string {
  return typeof value === "string" && NONCE_PATTERN.test(value)
}

export function putHandoff(nonce: string, accessToken: string, refreshToken: string): void {
  if (!PREVIEW_HANDOFF_ENABLED || !isHandoffNonce(nonce)) return
  const now = Date.now()
  for (const [key, entry] of store) if (entry.expiresAt < now) store.delete(key)
  store.set(nonce, { accessToken, refreshToken, expiresAt: now + TTL_MS })
}

export function takeHandoff(nonce: string): HandoffEntry | null {
  if (!PREVIEW_HANDOFF_ENABLED || !isHandoffNonce(nonce)) return null
  const entry = store.get(nonce)
  if (!entry) return null
  store.delete(nonce)
  return entry.expiresAt >= Date.now() ? entry : null
}
