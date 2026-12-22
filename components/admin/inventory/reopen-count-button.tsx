"use client"

import { useRouter } from "next/navigation"
import { useState, useTransition } from "react"
import { RotateCcw } from "lucide-react"
import { toast } from "sonner"
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { reopenCount } from "@/app/admin/inventory/count-actions"

export function ReopenCountButton({ countId }: { countId: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [pending, start] = useTransition()

  function confirm() {
    start(async () => {
      const res = await reopenCount(countId)
      if (!res.ok) {
        toast.error(res.error ?? "Could not reopen the count.")
        return
      }
      setOpen(false)
      toast.success("Count reopened. Finalize it again when you're done editing.")
      router.refresh()
    })
  }

  return (
    <AlertDialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
      <AlertDialogTrigger asChild>
        <Button variant="outline" size="sm">
          <RotateCcw className="size-4" aria-hidden />
          Reopen count
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Reopen this count?</AlertDialogTitle>
          <AlertDialogDescription className="leading-relaxed">
            The count goes back to draft so it can be edited. The stock adjustments it made are removed until you
            finalize it again, and a scheduled checklist it completed will show as open. Entered quantities are kept.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <Button onClick={confirm} disabled={pending}>
            {pending ? "Reopening…" : "Reopen count"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
