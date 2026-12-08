"use client"

import { useTransition } from "react"
import { useRouter } from "next/navigation"
import { ClipboardList } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { startInventoryCount } from "@/app/admin/inventory/actions"

export function StartCountButton({
  locationId,
  label = "Start new count",
  variant = "default",
}: {
  locationId: number
  label?: string
  variant?: "default" | "outline"
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()

  return (
    <Button
      variant={variant}
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const result = await startInventoryCount(locationId)
          if (!result?.ok || !result.id) {
            toast.error(result?.error ?? "Could not start the count.")
            return
          }
          router.push(`/admin/inventory/counts/${result.id}`)
        })
      }
    >
      <ClipboardList className="mr-1.5 h-4 w-4" aria-hidden="true" />
      {pending ? "Preparing…" : label}
    </Button>
  )
}
