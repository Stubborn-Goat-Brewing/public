"use client"

import { useRef, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { createClient } from "@supabase/supabase-js"
import { FileImage, FileText, Loader2, Paperclip, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { finishInvoiceFileUpload, removeInvoiceFile, startInvoiceFileUpload } from "@/app/admin/inventory/invoice-file-actions"
import { normalizeActionResult } from "@/lib/admin/action-result"
import { INVOICE_MAX_BYTES, invoiceFileMime } from "@/lib/inventory/invoices"

export interface InvoiceFileRow {
  id: string
  name: string
  size: number
  mime: string
  url: string | null
  isOriginal: boolean
}

async function sha256(file: File): Promise<string | null> {
  try {
    const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer())
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("")
  } catch {
    return null
  }
}

function formatSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function InvoiceFiles({
  invoiceId,
  files,
  editable,
}: {
  invoiceId: string
  files: InvoiceFileRow[]
  editable: boolean
}) {
  const router = useRouter()
  const inputRef = useRef<HTMLInputElement>(null)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [removing, startRemove] = useTransition()
  const [removingId, setRemovingId] = useState<string | null>(null)
  const remaining = Math.max(0, 20 - files.length)

  async function uploadOne(file: File): Promise<string | null> {
    const mime = invoiceFileMime(file)
    if (!mime) return `${file.name}: attach a PDF or a photo (JPEG, PNG, WebP, or HEIC).`
    if (file.size > INVOICE_MAX_BYTES) return `${file.name}: files must be 20 MB or smaller.`

    const started = await startInvoiceFileUpload({ invoiceId, fileSize: file.size, mime })
    const result = normalizeActionResult(started)
    if (!result.ok || !started?.path || !started.token) return `${file.name}: ${result.error ?? "couldn't start the upload."}`

    const storage = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
      auth: { persistSession: false },
    }).storage
    const { error } = await storage.from("invoices").uploadToSignedUrl(started.path, started.token, file, { contentType: mime })
    if (error) return `${file.name}: the upload failed.`

    const finished = normalizeActionResult(
      await finishInvoiceFileUpload({
        invoiceId,
        path: started.path,
        name: file.name,
        size: file.size,
        mime,
        sha256: await sha256(file),
      }),
    )
    return finished.ok ? null : `${file.name}: ${finished.error ?? "couldn't save the file."}`
  }

  async function onPick(list: FileList | null) {
    const picked = [...(list ?? [])]
    if (inputRef.current) inputRef.current.value = ""
    if (!picked.length) return
    if (picked.length > remaining) {
      toast.error(`You can attach ${remaining} more file${remaining === 1 ? "" : "s"} to this invoice.`)
      return
    }
    setProgress({ done: 0, total: picked.length })
    const errors: string[] = []
    for (const [i, file] of picked.entries()) {
      const error = await uploadOne(file)
      if (error) errors.push(error)
      setProgress({ done: i + 1, total: picked.length })
    }
    setProgress(null)
    const added = picked.length - errors.length
    if (added) toast.success(`Attached ${added} file${added === 1 ? "" : "s"}.`)
    for (const e of errors) toast.error(e)
    router.refresh()
  }

  function remove(file: InvoiceFileRow) {
    setRemovingId(file.id)
    startRemove(async () => {
      const result = normalizeActionResult(await removeInvoiceFile(file.id))
      setRemovingId(null)
      if (!result.ok) return void toast.error(result.error ?? "Couldn't remove the file.")
      toast.success("File removed.")
      router.refresh()
    })
  }

  return (
    <section aria-labelledby="invoice-files-heading" className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="invoice-files-heading" className="text-sm font-semibold text-foreground">
            Files
          </h2>
          <p className="text-pretty text-xs leading-relaxed text-muted-foreground">
            Add extra pages, credit memos, or delivery slips. PDFs or photos, up to 20 MB each.
          </p>
        </div>
        {editable ? (
          <>
            <input
              ref={inputRef}
              type="file"
              multiple
              accept="application/pdf,.pdf,image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif"
              className="sr-only"
              id="invoice-files-input"
              onChange={(e) => onPick(e.target.files)}
              disabled={progress !== null || remaining === 0}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={progress !== null || remaining === 0}
              onClick={() => inputRef.current?.click()}
            >
              {progress ? (
                <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Paperclip className="mr-1.5 h-4 w-4" aria-hidden="true" />
              )}
              {progress ? `Uploading ${Math.min(progress.done + 1, progress.total)} of ${progress.total}` : "Attach files"}
            </Button>
          </>
        ) : null}
      </div>

      {files.length === 0 ? (
        <p className="text-sm text-muted-foreground">No files attached. This invoice was entered by hand.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {files.map((file) => {
            const Icon = file.mime.startsWith("image/") ? FileImage : FileText
            return (
              <li key={file.id} className="flex items-center gap-3 py-2">
                <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  {file.url ? (
                    <a
                      href={file.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block truncate text-sm font-medium text-foreground underline-offset-4 hover:underline"
                    >
                      {file.name}
                      <span className="sr-only"> (opens in a new tab)</span>
                    </a>
                  ) : (
                    <span className="block truncate text-sm font-medium text-foreground">{file.name}</span>
                  )}
                  <span className="block text-xs text-muted-foreground">
                    {formatSize(file.size)}
                    {file.isOriginal ? " · Original upload" : ""}
                  </span>
                </span>
                {editable && !file.isOriginal ? (
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8 text-muted-foreground hover:text-destructive"
                    disabled={removing}
                    onClick={() => remove(file)}
                    aria-label={`Remove ${file.name}`}
                  >
                    {removingId === file.id ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    )}
                  </Button>
                ) : null}
              </li>
            )
          })}
        </ul>
      )}
      <p role="status" className="sr-only">
        {progress ? `Uploading file ${Math.min(progress.done + 1, progress.total)} of ${progress.total}` : ""}
      </p>
    </section>
  )
}
