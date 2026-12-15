"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Check, Loader2, Pencil, Plus, Trash2, X } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { deleteVendorProduct, saveVendorProduct } from "@/app/admin/inventory/invoice-actions"

export interface VendorItemRow {
  id: string
  vendor_id: string
  vendor_name: string
  vendor_item_code: string | null
  notes: string | null
}

const SELECT_CLASS =
  "h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"

export function VendorItemsEditor({
  productId,
  currentVendorId,
  items,
  vendors,
}: {
  productId: string
  currentVendorId: string | null
  items: VendorItemRow[]
  vendors: { id: string; name: string }[]
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState({ vendorId: "", code: "", notes: "" })
  const listed = new Set(items.map((i) => i.vendor_id))
  const available = vendors.filter((v) => !listed.has(v.id))

  function begin(row: VendorItemRow | null) {
    setEditing(row?.id ?? "new")
    setDraft({
      vendorId: row?.vendor_id ?? available[0]?.id ?? "",
      code: row?.vendor_item_code ?? "",
      notes: row?.notes ?? "",
    })
  }

  function save() {
    if (!draft.vendorId) return toast.error("Choose a vendor.")
    startTransition(async () => {
      const result = await saveVendorProduct({
        id: editing === "new" ? null : editing,
        productId,
        vendorId: draft.vendorId,
        code: draft.code,
        notes: draft.notes,
      })
      if (!result?.ok) return void toast.error(result?.error ?? "Couldn't save.")
      setEditing(null)
      router.refresh()
    })
  }

  function remove(row: VendorItemRow) {
    startTransition(async () => {
      const result = await deleteVendorProduct({ id: row.id, productId })
      if (!result?.ok) return void toast.error(result?.error ?? "Couldn't remove.")
      router.refresh()
    })
  }

  const form = (
    <div className="grid gap-2 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1.4fr)_auto] sm:items-end">
      <div className="flex flex-col gap-1">
        <Label htmlFor="vi-vendor" className="text-xs font-normal text-muted-foreground">
          Vendor
        </Label>
        <select
          id="vi-vendor"
          className={SELECT_CLASS}
          value={draft.vendorId}
          disabled={pending || editing !== "new"}
          onChange={(e) => setDraft({ ...draft, vendorId: e.target.value })}
        >
          {editing !== "new" ? (
            <option value={draft.vendorId}>{items.find((i) => i.id === editing)?.vendor_name}</option>
          ) : (
            available.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))
          )}
        </select>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="vi-code" className="text-xs font-normal text-muted-foreground">
          Item number
        </Label>
        <Input
          id="vi-code"
          value={draft.code}
          maxLength={60}
          disabled={pending}
          className="font-mono"
          onChange={(e) => setDraft({ ...draft, code: e.target.value })}
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="vi-notes" className="text-xs font-normal text-muted-foreground">
          Notes
        </Label>
        <Input
          id="vi-notes"
          value={draft.notes}
          maxLength={500}
          disabled={pending}
          placeholder="e.g. backup source"
          onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
        />
      </div>
      <div className="flex gap-1">
        <Button size="sm" onClick={save} disabled={pending}>
          {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Check className="h-4 w-4" aria-hidden="true" />}
          <span className="sr-only sm:not-sr-only sm:ml-1.5">Save</span>
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setEditing(null)} disabled={pending}>
          <X className="h-4 w-4" aria-hidden="true" />
          <span className="sr-only">Cancel</span>
        </Button>
      </div>
    </div>
  )

  return (
    <div className="flex flex-col gap-3">
      <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
        {items.length === 0 && editing !== "new" ? (
          <li className="px-4 py-6 text-center text-sm text-muted-foreground">No vendors listed yet.</li>
        ) : null}
        {items.map((row) =>
          editing === row.id ? (
            <li key={row.id} className="p-3">
              {form}
            </li>
          ) : (
            <li key={row.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium text-foreground">
                  {row.vendor_name}
                  {row.vendor_id === currentVendorId ? (
                    <span className="ml-2 rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
                      Ordering from
                    </span>
                  ) : null}
                </p>
                {row.notes ? <p className="text-xs leading-relaxed text-muted-foreground">{row.notes}</p> : null}
              </div>
              <span className="font-mono text-sm text-foreground">
                {row.vendor_item_code ?? <span className="font-sans text-muted-foreground">No item #</span>}
              </span>
              <div className="flex gap-1">
                <Button size="icon" variant="ghost" onClick={() => begin(row)} disabled={pending || editing !== null}>
                  <Pencil className="h-4 w-4" aria-hidden="true" />
                  <span className="sr-only">Edit {row.vendor_name}</span>
                </Button>
                <Button size="icon" variant="ghost" onClick={() => remove(row)} disabled={pending || editing !== null}>
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  <span className="sr-only">Remove {row.vendor_name}</span>
                </Button>
              </div>
            </li>
          ),
        )}
        {editing === "new" ? <li className="p-3">{form}</li> : null}
      </ul>
      {editing === null && available.length > 0 ? (
        <div>
          <Button size="sm" variant="outline" onClick={() => begin(null)}>
            <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
            Add vendor
          </Button>
        </div>
      ) : null}
    </div>
  )
}
