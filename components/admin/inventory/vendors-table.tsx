"use client"

import { useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Pencil, Plus, Search, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { deleteVendor, saveVendor } from "@/app/admin/inventory/actions"
import { suggestVendorCode } from "@/lib/inventory/sku"
import { cn } from "@/lib/utils"

export interface Vendor {
  id: string
  name: string
  code: string
  contact_name: string | null
  email: string | null
  phone: string | null
  website: string | null
  account_number: string | null
  address: string | null
  ordering_notes: string | null
  notes: string | null
  is_active: boolean
}

export type VendorWithCounts = Vendor & { product_count: number }

export function VendorsTable({ vendors }: { vendors: VendorWithCounts[] }) {
  const [query, setQuery] = useState("")
  const [showInactive, setShowInactive] = useState(false)
  const [editing, setEditing] = useState<Vendor | "new" | null>(null)

  const filtered = vendors.filter((v) => {
    if (!showInactive && !v.is_active) return false
    const q = query.trim().toLowerCase()
    return !q || `${v.name} ${v.code} ${v.contact_name ?? ""}`.toLowerCase().includes(q)
  })

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2 md:flex-row md:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            type="search"
            placeholder="Search vendors"
            aria-label="Search vendors"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="pl-8"
          />
        </div>
        <div className="flex items-center gap-2">
          <Switch id="show-inactive" checked={showInactive} onCheckedChange={setShowInactive} />
          <Label htmlFor="show-inactive" className="text-sm">
            Show inactive
          </Label>
        </div>
        <Button onClick={() => setEditing("new")}>
          <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
          Add vendor
        </Button>
      </div>

      <div className="overflow-x-auto rounded-lg border border-border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Vendor</TableHead>
              <TableHead>Code</TableHead>
              <TableHead>Contact</TableHead>
              <TableHead className="text-right">Current products</TableHead>
              <TableHead>
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">
                  No vendors match.
                </TableCell>
              </TableRow>
            ) : (
              filtered.map((v) => (
                <TableRow key={v.id}>
                  <TableCell>
                    <Link
                      href={`/admin/inventory/vendors/${v.id}`}
                      className="font-medium text-foreground underline-offset-4 hover:underline"
                    >
                      {v.name}
                    </Link>
                    {!v.is_active ? (
                      <Badge variant="outline" className="ml-2">
                        Inactive
                      </Badge>
                    ) : null}
                  </TableCell>
                  <TableCell className="font-mono">{v.code}</TableCell>
                  <TableCell>
                    <span className="text-foreground">{v.contact_name ?? "—"}</span>
                    {v.email ? <span className="block text-xs text-muted-foreground">{v.email}</span> : null}
                    {v.phone ? <span className="block text-xs text-muted-foreground">{v.phone}</span> : null}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{v.product_count}</TableCell>
                  <TableCell>
                    <div className="flex justify-end">
                      <Button size="icon" variant="ghost" onClick={() => setEditing(v)} aria-label={`Edit ${v.name}`}>
                        <Pencil className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      {editing ? (
        <VendorDialog
          key={editing === "new" ? "new" : editing.id}
          vendor={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  )
}

export function EditVendorButton({ vendor }: { vendor: Vendor }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Pencil className="mr-1.5 h-4 w-4" aria-hidden="true" />
        Edit vendor
      </Button>
      {open ? <VendorDialog vendor={vendor} onClose={() => setOpen(false)} /> : null}
    </>
  )
}

function VendorDialog({ vendor, onClose }: { vendor: Vendor | null; onClose: () => void }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [codeTouched, setCodeTouched] = useState(Boolean(vendor))
  const [form, setForm] = useState({
    name: vendor?.name ?? "",
    code: vendor?.code ?? "",
    contact_name: vendor?.contact_name ?? "",
    email: vendor?.email ?? "",
    phone: vendor?.phone ?? "",
    website: vendor?.website ?? "",
    account_number: vendor?.account_number ?? "",
    address: vendor?.address ?? "",
    ordering_notes: vendor?.ordering_notes ?? "",
    notes: vendor?.notes ?? "",
    is_active: vendor?.is_active ?? true,
  })

  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }))

  function submit(e: React.FormEvent) {
    e.preventDefault()
    startTransition(async () => {
      const result = await saveVendor({ id: vendor?.id, ...form })
      if (!result?.ok) {
        toast.error(result?.error ?? "Could not save vendor.")
        return
      }
      toast.success(vendor ? "Vendor updated." : "Vendor added.")
      onClose()
      router.refresh()
    })
  }

  function remove() {
    if (!vendor) return
    startTransition(async () => {
      const result = await deleteVendor(vendor.id)
      if (!result?.ok) {
        toast.error(result?.error ?? "Could not delete vendor.")
        return
      }
      toast.success("Vendor deleted.")
      onClose()
      router.push("/admin/inventory/vendors")
      router.refresh()
    })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{vendor ? `Edit ${vendor.name}` : "Add vendor"}</DialogTitle>
            <DialogDescription>
              The company we buy from. Its two-letter code starts the Item ID of every new product sourced from it.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
            <Field id="v-name" label="Vendor name">
              <Input
                id="v-name"
                required
                maxLength={120}
                value={form.name}
                onChange={(e) => {
                  const name = e.target.value
                  setForm((f) => ({ ...f, name, code: codeTouched ? f.code : suggestVendorCode(name) }))
                }}
              />
            </Field>
            <Field id="v-code" label="Code">
              <Input
                id="v-code"
                required
                maxLength={2}
                pattern="[A-Za-z0-9]{2}"
                className="font-mono uppercase"
                value={form.code}
                onChange={(e) => {
                  setCodeTouched(true)
                  setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))
                }}
              />
            </Field>
          </div>
          {vendor ? (
            <p className="-mt-2 text-xs leading-relaxed text-muted-foreground">
              Changing the code affects new Item IDs only. Existing products keep theirs until their vendor, category,
              or name changes.
            </p>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="v-contact" label="Contact name">
              <Input id="v-contact" maxLength={120} value={form.contact_name} onChange={set("contact_name")} />
            </Field>
            <Field id="v-account" label="Account number">
              <Input id="v-account" maxLength={80} value={form.account_number} onChange={set("account_number")} />
            </Field>
            <Field id="v-email" label="Email">
              <Input id="v-email" type="email" maxLength={254} value={form.email} onChange={set("email")} />
            </Field>
            <Field id="v-phone" label="Phone">
              <Input id="v-phone" type="tel" maxLength={40} value={form.phone} onChange={set("phone")} />
            </Field>
            <Field id="v-website" label="Website or ordering portal" className="sm:col-span-2">
              <Input id="v-website" maxLength={300} value={form.website} onChange={set("website")} />
            </Field>
            <Field id="v-address" label="Address" className="sm:col-span-2">
              <Textarea id="v-address" rows={2} maxLength={500} value={form.address} onChange={set("address")} />
            </Field>
            <Field id="v-ordering" label="Ordering notes" className="sm:col-span-2" hint="Order days, minimums, delivery windows.">
              <Textarea id="v-ordering" rows={2} maxLength={1000} value={form.ordering_notes} onChange={set("ordering_notes")} />
            </Field>
            <Field id="v-notes" label="Notes" className="sm:col-span-2">
              <Textarea id="v-notes" rows={2} maxLength={2000} value={form.notes} onChange={set("notes")} />
            </Field>
          </div>

          <div className="flex items-center gap-2">
            <Switch
              id="v-active"
              checked={form.is_active}
              onCheckedChange={(checked) => setForm((f) => ({ ...f, is_active: checked }))}
            />
            <Label htmlFor="v-active">Active (available when adding products)</Label>
          </div>

          <DialogFooter className="gap-2 sm:justify-between">
            {vendor ? (
              <Button type="button" variant="ghost" className="text-destructive" onClick={remove} disabled={pending}>
                <Trash2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
                Delete
              </Button>
            ) : (
              <span />
            )}
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? "Saving…" : "Save vendor"}
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function Field({
  id,
  label,
  hint,
  className,
  children,
}: {
  id: string
  label: string
  hint?: string
  className?: string
  children: React.ReactNode
}) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint ? <p className="text-xs leading-relaxed text-muted-foreground">{hint}</p> : null}
    </div>
  )
}
