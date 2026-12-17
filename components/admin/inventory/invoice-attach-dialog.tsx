"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Link2, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { linkInvoiceOrder } from "@/app/admin/inventory/invoice-v2-actions"
import { normalizeActionResult } from "@/lib/admin/action-result"
import { formatCountDate } from "@/lib/inventory/format"
import { formatMoney } from "@/lib/inventory/invoices"

export interface AttachableInvoice {
  id: string
  vendor_name: string
  invoice_number: string | null
  invoice_date: string | null
  total: number | null
  order_numbers: number[]
}

export function InvoiceAttachDialog({ orderId, invoices }: { orderId: string; invoices: AttachableInvoice[] }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  function attach() {
    if (!selected) return void toast.error("Choose an invoice to attach.")
    startTransition(async () => {
      const result = normalizeActionResult(await linkInvoiceOrder({ invoiceId: selected, orderId }))
      if (!result.ok) return void toast.error(result.error ?? "Couldn't attach the invoice.")
      toast.success("Invoice attached to this order. Its checks were rerun.")
      setOpen(false)
      setSelected(null)
      router.refresh()
    })
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          <Link2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
          Attach existing
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Attach an existing invoice</DialogTitle>
          <DialogDescription>
            Use this when one invoice covers several orders, or it was uploaded before this order was linked. Only
            unapproved invoices from this order&apos;s supplier are listed.
          </DialogDescription>
        </DialogHeader>

        {invoices.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
            No unapproved invoices from this supplier to attach.
          </p>
        ) : (
          <fieldset className="flex max-h-80 flex-col gap-2 overflow-y-auto">
            <legend className="sr-only">Invoices</legend>
            {invoices.map((inv) => (
              <label
                key={inv.id}
                className="flex cursor-pointer items-center gap-3 rounded-md border border-border px-3 py-2 has-[:checked]:border-primary has-[:checked]:bg-primary/10"
              >
                <input
                  type="radio"
                  name="attach-invoice"
                  value={inv.id}
                  checked={selected === inv.id}
                  onChange={() => setSelected(inv.id)}
                  className="accent-primary"
                  disabled={pending}
                />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-foreground">
                    {inv.vendor_name}
                    {inv.invoice_number ? ` #${inv.invoice_number}` : ""}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {inv.invoice_date ? formatCountDate(inv.invoice_date) : "No date"}
                    {inv.order_numbers.length
                      ? ` · On order${inv.order_numbers.length === 1 ? "" : "s"} ${inv.order_numbers.map((n) => `#${n}`).join(", ")}`
                      : " · No order yet"}
                  </span>
                </span>
                <span className="tabular-nums text-sm text-foreground">{formatMoney(inv.total)}</span>
              </label>
            ))}
          </fieldset>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending}>
            Cancel
          </Button>
          <Button type="button" onClick={attach} disabled={pending || !selected}>
            {pending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            Attach to order
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
