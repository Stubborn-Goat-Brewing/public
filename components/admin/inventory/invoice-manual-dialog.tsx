"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Loader2, PencilLine } from "lucide-react"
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
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"
import { createManualInvoice } from "@/app/admin/inventory/invoice-file-actions"
import { normalizeActionResult } from "@/lib/admin/action-result"
import { todayDateInput } from "@/lib/inventory/format"
import type { VendorOption } from "./invoice-upload-dialog"

export function InvoiceManualDialog({
  orderId = null,
  orderVendors = [],
  vendors,
  triggerLabel = "Enter by hand",
}: {
  orderId?: string | null
  orderVendors?: VendorOption[]
  vendors: VendorOption[]
  triggerLabel?: string
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [pending, startTransition] = useTransition()
  const [vendorId, setVendorId] = useState(orderVendors.length === 1 ? orderVendors[0].id : "")
  const orderVendorIds = new Set(orderVendors.map((v) => v.id))
  const otherVendors = vendors.filter((v) => !orderVendorIds.has(v.id))

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    if (!vendorId) return void toast.error("Choose the supplier this invoice is from.")
    const totalRaw = String(form.get("total") ?? "").trim()
    const total = totalRaw === "" ? null : Number(totalRaw)
    if (total !== null && !Number.isFinite(total)) return void toast.error("Enter a valid total.")
    const dueDate = String(form.get("due_date") ?? "") || null

    startTransition(async () => {
      const raw = await createManualInvoice({
        vendorId,
        invoiceNumber: String(form.get("invoice_number") ?? ""),
        invoiceDate: String(form.get("invoice_date") ?? ""),
        dueDate,
        total,
        orderIds: orderId ? [orderId] : [],
        notes: String(form.get("notes") ?? "").trim() || null,
      })
      const result = normalizeActionResult(raw)
      if (!result.ok || !result.rowId) return void toast.error(result.error ?? "Couldn't create the invoice.")
      toast.success("Invoice created. Add its lines and attach the paperwork.")
      setOpen(false)
      router.push(`/admin/inventory/invoices/${result.rowId}`)
    })
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          <PencilLine className="mr-1.5 h-4 w-4" aria-hidden="true" />
          {triggerLabel}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="flex flex-col gap-5">
          <DialogHeader>
            <DialogTitle>Enter invoice by hand</DialogTitle>
            <DialogDescription>
              For invoices you don&apos;t have as a file yet, or paper ones you&apos;ll photograph later. You can add lines and
              attach files on the next page.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-2">
            <Label htmlFor="manual-vendor">Supplier</Label>
            <Select value={vendorId} onValueChange={setVendorId} disabled={pending}>
              <SelectTrigger id="manual-vendor">
                <SelectValue placeholder="Choose a supplier" />
              </SelectTrigger>
              <SelectContent>
                {orderVendors.length ? (
                  <SelectGroup>
                    <SelectLabel>On this order</SelectLabel>
                    {orderVendors.map((v) => (
                      <SelectItem key={v.id} value={v.id}>
                        {v.name}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                ) : null}
                <SelectGroup>
                  {orderVendors.length ? <SelectLabel>Other suppliers</SelectLabel> : null}
                  {otherVendors.map((v) => (
                    <SelectItem key={v.id} value={v.id}>
                      {v.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="manual-number">Invoice number</Label>
              <Input id="manual-number" name="invoice_number" required maxLength={60} disabled={pending} autoComplete="off" />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="manual-total">Total (optional)</Label>
              <Input id="manual-total" name="total" type="number" step="0.01" inputMode="decimal" disabled={pending} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="manual-date">Invoice date</Label>
              <Input id="manual-date" name="invoice_date" type="date" required defaultValue={todayDateInput()} disabled={pending} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="manual-due">Due date (optional)</Label>
              <Input id="manual-due" name="due_date" type="date" disabled={pending} />
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="manual-notes">Notes (optional)</Label>
            <Textarea id="manual-notes" name="notes" maxLength={2000} rows={2} disabled={pending} />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              Create invoice
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
