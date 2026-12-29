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
import { startRoutineCount } from "@/app/admin/inventory/routine-actions"
import { formatCountDate } from "@/lib/inventory/format"
import { cn } from "@/lib/utils"

export interface StartableChecklist {
  runId: string
  name: string
  dueOn: string
  overdue: boolean
}

export interface StartableLocation {
  id: number
  name: string
  draftId: string | null
  checklists: StartableChecklist[]
}

const FULL_COUNT = "full"

function defaultChecklist(location: StartableLocation | undefined) {
  return location?.checklists[0]?.runId ?? FULL_COUNT
}

const optionClass = (active: boolean) =>
  cn(
    "flex cursor-pointer items-center justify-between gap-3 rounded-md border border-border p-3 text-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
    active ? "border-primary bg-primary/10" : "hover:bg-muted",
  )

export function StartInventoryButton({ locations }: { locations: StartableLocation[] }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState<number | null>(locations.length === 1 ? locations[0].id : null)
  const [checklist, setChecklist] = useState<string>(() =>
    defaultChecklist(locations.length === 1 ? locations[0] : undefined),
  )
  const [pending, startTransition] = useTransition()
  const choice = locations.find((l) => l.id === selected)

  function chooseLocation(id: number) {
    setSelected(id)
    setChecklist(defaultChecklist(locations.find((l) => l.id === id)))
  }

  function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!choice) return
    if (choice.draftId) {
      router.push(`/admin/inventory/counts/${choice.draftId}`)
      return
    }
    startTransition(async () => {
      const result =
        checklist === FULL_COUNT
          ? await startCountV2({ locationId: choice.id })
          : await startRoutineCount({ runId: checklist, locationId: choice.id })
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
          <form onSubmit={submit} className="flex flex-col gap-5">
            <DialogHeader>
              <DialogTitle>Start new inventory</DialogTitle>
              <DialogDescription>Choose the location and the checklist you are counting.</DialogDescription>
            </DialogHeader>

            <fieldset className="flex flex-col gap-2">
              <legend className="mb-2 text-sm font-medium text-foreground">Location</legend>
              {locations.map((l) => (
                <label key={l.id} className={optionClass(selected === l.id)}>
                  <span className="flex items-center gap-3">
                    <input
                      type="radio"
                      name="location"
                      value={l.id}
                      checked={selected === l.id}
                      onChange={() => chooseLocation(l.id)}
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
            ) : choice ? (
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-2 text-sm font-medium text-foreground">Checklist</legend>
                {choice.checklists.length === 0 ? (
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    No count checklists are due for {choice.name}.
                  </p>
                ) : null}
                {choice.checklists.map((c) => (
                  <label key={c.runId} className={optionClass(checklist === c.runId)}>
                    <span className="flex items-center gap-3">
                      <input
                        type="radio"
                        name="checklist"
                        value={c.runId}
                        checked={checklist === c.runId}
                        onChange={() => setChecklist(c.runId)}
                        className="h-4 w-4 accent-primary"
                      />
                      <span className="flex flex-col">
                        <span className="font-medium text-foreground">{c.name}</span>
                        <span className="text-xs text-muted-foreground">Due {formatCountDate(c.dueOn)}</span>
                      </span>
                    </span>
                    {c.overdue ? <span className="text-xs font-medium text-destructive">Overdue</span> : null}
                  </label>
                ))}
                <label className={optionClass(checklist === FULL_COUNT)}>
                  <span className="flex items-center gap-3">
                    <input
                      type="radio"
                      name="checklist"
                      value={FULL_COUNT}
                      checked={checklist === FULL_COUNT}
                      onChange={() => setChecklist(FULL_COUNT)}
                      className="h-4 w-4 accent-primary"
                    />
                    <span className="flex flex-col">
                      <span className="font-medium text-foreground">Full count</span>
                      <span className="text-xs text-muted-foreground">
                        Every stocked item at this location, in all categories
                      </span>
                    </span>
                  </span>
                </label>
              </fieldset>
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
