"use client"

import { useEffect, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Copy, Eye, EyeOff, KeyRound, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { clearVendorCredentials, revealVendorCredentials } from "@/app/admin/inventory/actions"

const HIDE_AFTER_MS = 60_000

export function VendorLoginCard({
  vendorId,
  updatedLabel,
  allowRemove = true,
}: {
  vendorId: string
  updatedLabel: string | null
  allowRemove?: boolean
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [revealed, setRevealed] = useState<{ username: string; password: string } | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)

  useEffect(() => {
    if (!revealed) return
    const timer = setTimeout(() => setRevealed(null), HIDE_AFTER_MS)
    return () => clearTimeout(timer)
  }, [revealed])

  function reveal() {
    startTransition(async () => {
      const result = await revealVendorCredentials(vendorId)
      if (!result.ok) {
        toast.error(result.error)
        return
      }
      setRevealed({ username: result.username, password: result.password })
      router.refresh()
    })
  }

  function clear() {
    startTransition(async () => {
      const result = await clearVendorCredentials(vendorId)
      if (!result.ok) {
        toast.error(result.error ?? "Could not remove the login.")
        return
      }
      setRevealed(null)
      setConfirmClear(false)
      toast.success("Shared login removed.")
      router.refresh()
    })
  }

  async function copy(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value)
      toast.success(`${label} copied.`)
    } catch {
      toast.error(`Could not copy the ${label.toLowerCase()}.`)
    }
  }

  return (
    <div className="flex flex-col gap-3 rounded-md border border-border bg-muted/30 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-sm font-medium text-foreground">
          <KeyRound className="h-4 w-4" aria-hidden="true" />
          Shared login
        </p>
        <div className="flex gap-2">
          {revealed ? (
            <Button variant="outline" size="sm" onClick={() => setRevealed(null)}>
              <EyeOff className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Hide
            </Button>
          ) : (
            <Button variant="outline" size="sm" onClick={reveal} disabled={pending}>
              <Eye className="mr-1.5 h-4 w-4" aria-hidden="true" />
              {pending ? "Revealing…" : "Reveal"}
            </Button>
          )}
          {!allowRemove ? null : confirmClear ? (
            <>
              <Button variant="destructive" size="sm" onClick={clear} disabled={pending}>
                Confirm remove
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setConfirmClear(false)}>
                Cancel
              </Button>
            </>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              className="text-destructive"
              onClick={() => setConfirmClear(true)}
              disabled={pending}
            >
              <Trash2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Remove
            </Button>
          )}
        </div>
      </div>

      {revealed ? (
        <dl className="grid gap-3 sm:grid-cols-2">
          <SecretRow label="Username" value={revealed.username} onCopy={copy} />
          <SecretRow label="Password" value={revealed.password} onCopy={copy} />
        </dl>
      ) : (
        <p className="font-mono text-sm tracking-widest text-muted-foreground" aria-label="Login hidden">
          •••••••• / ••••••••
        </p>
      )}
      <p className="text-xs leading-relaxed text-muted-foreground">
        {revealed ? "Hides automatically after one minute. " : ""}
        {updatedLabel ?? "Encrypted in the database vault."}
      </p>
    </div>
  )
}

function SecretRow({
  label,
  value,
  onCopy,
}: {
  label: string
  value: string
  onCopy: (label: string, value: string) => void
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="flex items-center gap-1">
        <span className="break-all font-mono text-sm text-foreground">{value}</span>
        <Button
          size="icon"
          variant="ghost"
          className="h-7 w-7 shrink-0"
          onClick={() => onCopy(label, value)}
          aria-label={`Copy ${label.toLowerCase()}`}
        >
          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
        </Button>
      </dd>
    </div>
  )
}
