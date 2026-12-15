"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { createClient } from "@supabase/supabase-js"
import { FileUp, Loader2 } from "lucide-react"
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
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"
import { startInvoiceUpload } from "@/app/admin/inventory/invoice-actions"
import { normalizeActionResult } from "@/lib/admin/action-result"
import { INVOICE_MAX_BYTES } from "@/lib/inventory/invoices"

export interface VendorOption {
  id: string
  name: string
}

type Stage = "idle" | "uploading" | "reading"

export function InvoiceUploadDialog({
  orderId,
  orderVendors = [],
  vendors,
  triggerLabel = "Upload invoice",
}: {
  orderId: string | null
  orderVendors?: VendorOption[]
  vendors: VendorOption[]
  triggerLabel?: string
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [vendorId, setVendorId] = useState(orderVendors.length === 1 ? orderVendors[0].id : "")
  const [file, setFile] = useState<File | null>(null)
  const [stage, setStage] = useState<Stage>("idle")
  const busy = stage !== "idle"
  const orderVendorIds = new Set(orderVendors.map((v) => v.id))
  const otherVendors = vendors.filter((v) => !orderVendorIds.has(v.id))

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!vendorId) return toast.error("Choose the vendor this invoice is from.")
    if (!file) return toast.error("Choose a PDF to upload.")
    if (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) return toast.error("Upload a PDF file.")
    if (file.size > INVOICE_MAX_BYTES) return toast.error("Invoices must be 20 MB or smaller.")

    setStage("uploading")
    const started = await startInvoiceUpload({ orderId, vendorId, fileName: file.name, fileSize: file.size })
    const result = normalizeActionResult(started)
    if (!result.ok || !started?.path || !started.token || !result.rowId) {
      setStage("idle")
      return toast.error(result.error ?? "Couldn't start the upload.")
    }
    const invoiceId = result.rowId

    const storage = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
      auth: { persistSession: false },
    }).storage
    const { error: uploadError } = await storage
      .from("invoices")
      .uploadToSignedUrl(started.path, started.token, file, { contentType: "application/pdf" })
    if (uploadError) {
      setStage("idle")
      return toast.error("The upload failed. Check your connection and try again.")
    }

    setStage("reading")
    try {
      const response = await fetch(`/admin/inventory/invoices/${invoiceId}/extract`, { method: "POST" })
      const body = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null
      if (!body?.ok) toast.error(body?.error ?? "The invoice was saved but couldn't be read. You can retry from the invoice.")
      else toast.success("Invoice read. Review the lines before approving.")
    } catch {
      toast.error("The invoice was saved but reading it timed out. You can retry from the invoice.")
    }
    setOpen(false)
    setStage("idle")
    setFile(null)
    router.push(`/admin/inventory/invoices/${invoiceId}`)
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
      <DialogTrigger asChild>
        <Button size="sm">
          <FileUp className="mr-1.5 h-4 w-4" aria-hidden="true" />
          {triggerLabel}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="flex flex-col gap-5">
          <DialogHeader>
            <DialogTitle>Upload invoice</DialogTitle>
            <DialogDescription>
              Upload the vendor&apos;s PDF. It&apos;s read automatically, and you review the prices before they&apos;re
              saved.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-2">
            <Label htmlFor="invoice-vendor">Vendor</Label>
            <Select value={vendorId} onValueChange={setVendorId} disabled={busy}>
              <SelectTrigger id="invoice-vendor">
                <SelectValue placeholder="Choose a vendor" />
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
                  {orderVendors.length ? <SelectLabel>Other vendors</SelectLabel> : null}
                  {otherVendors.map((v) => (
                    <SelectItem key={v.id} value={v.id}>
                      {v.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="invoice-file">Invoice PDF</Label>
            <Input
              id="invoice-file"
              type="file"
              accept="application/pdf,.pdf"
              disabled={busy}
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
            <p className="text-xs leading-relaxed text-muted-foreground">
              Paper invoices: scan them to PDF first. Up to 20 MB.
            </p>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              {stage === "uploading" ? "Uploading…" : stage === "reading" ? "Reading invoice…" : "Upload and read"}
            </Button>
          </DialogFooter>
          {stage === "reading" ? (
            <p role="status" className="text-xs leading-relaxed text-muted-foreground">
              This can take up to a minute for long or scanned invoices. Keep this window open.
            </p>
          ) : null}
        </form>
      </DialogContent>
    </Dialog>
  )
}
