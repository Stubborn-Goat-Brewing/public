"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { ClipboardList } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { startCountV2 } from "@/app/admin/inventory/count-actions"
import { cn } from "@/lib/utils"

export interface StartableLocation {
  id: number
  name: string
  draftId: string | null
}

export function StartInventoryButton({ locations }: { locations: StartableLocation[] }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState<number | null>(locations.length === 1 ? locations[0].id : null)
  const [pending, startTransition] = useTransition()
  const choice = locations.find((l) => l.id === selected)

  function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!choice) return
    if (choice.draftId) {
      router.push(`/admin/inventory/counts/${choice.draftId}`)
      return
    }
    startTransition(async () => {
      const result = await startCountV2({ locationId: choice.id })
      if (!result?.ok || !result.id) {
        toast.error(result?.error ?? "Could not start the inventory.")
        return
      }
      router.push(`/admin/inventory/counts/${result.id}`)
    })
  }

  return (
    <>
      <Button onClick={() => setOpen(true)} disabled={locations.length === 0}>
        <ClipboardList className="mr-1.5 h-4 w-4" aria-hidden="true" />
        Start new inventory
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <form onSubmit={submit} className="flex flex-col gap-4">
            <DialogHeader>
              <DialogTitle>Start new inventory</DialogTitle>
              <DialogDescription>Choose the location you are counting.</DialogDescription>
            </DialogHeader>

            <fieldset className="flex flex-col gap-2">
              <legend className="sr-only">Location</legend>
              {locations.map((l) => (
                <label
                  key={l.id}
                  className={cn(
                    "flex cursor-pointer items-center justify-between gap-3 rounded-md border border-border p-3 text-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                    selected === l.id ? "border-primary bg-primary/10" : "hover:bg-muted",
                  )}
                >
                  <span className="flex items-center gap-3">
                    <input
                      type="radio"
                      name="location"
                      value={l.id}
                      checked={selected === l.id}
                      onChange={() => setSelected(l.id)}
                      className="h-4 w-4 accent-primary"
                    />
                    <span className="font-medium text-foreground">{l.name}</span>
                  </span>
                  {l.draftId ? <span className="text-xs text-muted-foreground">Count in progress</span> : null}
                </label>
              ))}
            </fieldset>

            {choice?.draftId ? (
              <p className="text-sm leading-relaxed text-muted-foreground">
                {choice.name} already has a count in progress. You&apos;ll pick up where it left off.
              </p>
            ) : null}

            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!choice || pending}>
                {pending ? "Preparing…" : choice?.draftId ? "Continue count" : "Start inventory"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
