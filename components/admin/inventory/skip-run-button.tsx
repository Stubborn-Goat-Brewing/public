"use client"

import { useState, useTransition } from "react"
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
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { skipChecklistRun } from "@/app/admin/inventory/routine-actions"

export function SkipRunButton({ runId, label }: { runId: string; label: string }) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState("")
  const [pending, start] = useTransition()
  const fieldId = `skip-reason-${runId}`
  const trimmed = reason.trim()

  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        Skip
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              start(async () => {
                const res = await skipChecklistRun({ runId, reason: trimmed })
                if (!res.ok) {
                  toast.error(res.error ?? "Could not skip.")
                  return
                }
                toast.success("Skipped.")
                setOpen(false)
                setReason("")
              })
            }}
          >
            <DialogHeader>
              <DialogTitle>Skip this checklist</DialogTitle>
              <DialogDescription>{label}. It comes off the list and the reason is kept in the history.</DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={fieldId}>Reason</Label>
              <Textarea
                id={fieldId}
                value={reason}
                maxLength={300}
                rows={3}
                placeholder="Closed for the holiday"
                onChange={(e) => setReason(e.target.value)}
                required
              />
            </div>
            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending || trimmed.length < 3}>
                {pending ? "Skipping…" : "Skip checklist"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
