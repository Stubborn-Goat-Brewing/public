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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { startOrderImport } from "@/app/admin/inventory/order-import-actions"
import { INVOICE_MAX_BYTES } from "@/lib/inventory/invoices"

type Stage = "idle" | "uploading" | "reading"

export function OrderImportUploadDialog({
  vendors,
  locations,
  defaultLocationId,
}: {
  vendors: { id: string; name: string }[]
  locations: { id: number; name: string }[]
  defaultLocationId: number | null
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [vendorId, setVendorId] = useState("")
  const [locationId, setLocationId] = useState(
    String(defaultLocationId ?? (locations.length === 1 ? locations[0].id : "")),
  )
  const [file, setFile] = useState<File | null>(null)
  const [stage, setStage] = useState<Stage>("idle")
  const busy = stage !== "idle"

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!vendorId) return toast.error("Choose the vendor this order was placed with.")
    if (!locationId) return toast.error("Choose the location the order is for.")
    if (!file) return toast.error("Choose a PDF to upload.")
    if (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) return toast.error("Upload a PDF file.")
    if (file.size > INVOICE_MAX_BYTES) return toast.error("Orders must be 20 MB or smaller.")

    setStage("uploading")
    const started = await startOrderImport({
      vendorId,
      locationId: Number(locationId),
      fileName: file.name,
      fileSize: file.size,
    })
    if (!started.ok || !started.id || !started.path || !started.token) {
      setStage("idle")
      return toast.error(started.error ?? "Couldn't start the upload.")
    }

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
      const response = await fetch(`/admin/inventory/order-imports/${started.id}/extract`, { method: "POST" })
      const body = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null
      if (!body?.ok) toast.error(body?.error ?? "The order was saved but couldn't be read. You can retry from the review page.")
      else toast.success("Order read. Review the lines before importing.")
    } catch {
      toast.error("The order was saved but reading it timed out. You can retry from the review page.")
    }
    setOpen(false)
    setStage("idle")
    setFile(null)
    router.push(`/admin/inventory/order-imports/${started.id}`)
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
      <DialogTrigger asChild>
        <Button variant="outline">
          <FileUp className="mr-1.5 h-4 w-4" aria-hidden="true" />
          Upload order
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="flex flex-col gap-5">
          <DialogHeader>
            <DialogTitle>Upload an order placed elsewhere</DialogTitle>
            <DialogDescription className="text-pretty leading-relaxed">
              For orders placed by phone, email, or a vendor portal. Upload the PDF confirmation; it&apos;s read
              automatically, and you review the lines before it becomes an order here.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-2">
            <Label htmlFor="order-import-vendor">Vendor</Label>
            <Select value={vendorId} onValueChange={setVendorId} disabled={busy}>
              <SelectTrigger id="order-import-vendor">
                <SelectValue placeholder="Choose a vendor" />
              </SelectTrigger>
              <SelectContent>
                {vendors.map((v) => (
                  <SelectItem key={v.id} value={v.id}>
                    {v.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="order-import-location">Location</Label>
            <Select value={locationId} onValueChange={setLocationId} disabled={busy}>
              <SelectTrigger id="order-import-location">
                <SelectValue placeholder="Choose a location" />
              </SelectTrigger>
              <SelectContent>
                {locations.map((l) => (
                  <SelectItem key={l.id} value={String(l.id)}>
                    {l.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="order-import-file">Order PDF</Label>
            <Input
              id="order-import-file"
              type="file"
              accept="application/pdf,.pdf"
              disabled={busy}
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
            <p className="text-xs leading-relaxed text-muted-foreground">
              Order emails: print them to PDF first. Up to 20 MB.
            </p>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              {stage === "uploading" ? "Uploading…" : stage === "reading" ? "Reading order…" : "Upload and read"}
            </Button>
          </DialogFooter>
          {stage === "reading" ? (
            <p role="status" className="text-xs leading-relaxed text-muted-foreground">
              This can take up to a minute for long or scanned orders. Keep this window open.
            </p>
          ) : null}
        </form>
      </DialogContent>
    </Dialog>
  )
}
