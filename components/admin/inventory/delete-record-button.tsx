"use client"

import { useRouter } from "next/navigation"
import { useState, useTransition } from "react"
import { Trash2 } from "lucide-react"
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
import { deleteCount } from "@/app/admin/inventory/count-actions"
import { deleteChecklistRun } from "@/app/admin/inventory/routine-actions"

const KINDS = {
  count: {
    action: deleteCount,
    title: "Delete this count?",
    redirect: "/admin/inventory/counts",
    success: "Count deleted.",
  },
  checklist: {
    action: deleteChecklistRun,
    title: "Delete this checklist?",
    redirect: "/admin/inventory/checklists",
    success: "Checklist deleted.",
  },
} as const

export function DeleteRecordButton({
  kind,
  id,
  description,
  stayOnPage = false,
  label,
}: {
  kind: keyof typeof KINDS
  id: string
  description: string
  stayOnPage?: boolean
  label?: string
}) {
  const config = KINDS[kind]
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [pending, start] = useTransition()

  function confirm() {
    start(async () => {
      const res = await config.action(id)
      if (!res.ok) {
        toast.error(res.error ?? "Could not delete.")
        return
      }
      setOpen(false)
      toast.success(config.success)
      if (stayOnPage) router.refresh()
      else router.push(config.redirect)
    })
  }

  return (
    <AlertDialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
      <AlertDialogTrigger asChild>
        <Button variant="outline" size="sm" className="text-destructive hover:text-destructive" aria-label={label}>
          <Trash2 className="size-4" aria-hidden />
          Delete
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{config.title}</AlertDialogTitle>
          <AlertDialogDescription className="leading-relaxed">{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <Button variant="destructive" onClick={confirm} disabled={pending}>
            {pending ? "Deleting…" : "Delete permanently"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
