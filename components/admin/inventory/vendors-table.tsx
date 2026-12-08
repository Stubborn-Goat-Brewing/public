"use client"

import { useId, useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { KeyRound, Pencil, Plus, Search, Trash2, UserPlus, X } from "lucide-react"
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
import {
  ACCOUNT_TYPE_LABELS,
  ACCOUNT_TYPES,
  MAX_VENDOR_CONTACTS,
  ORDERING_METHOD_LABELS,
  ORDERING_METHODS,
  type AccountType,
  type OrderingMethod,
  type Vendor,
} from "@/lib/inventory/vendors"
import { cn } from "@/lib/utils"

export type { Vendor }
export type VendorWithCounts = Vendor & { product_count: number }

export function VendorsTable({ vendors }: { vendors: VendorWithCounts[] }) {
  const [query, setQuery] = useState("")
  const [showInactive, setShowInactive] = useState(false)
  const [editing, setEditing] = useState<Vendor | "new" | null>(null)

  const filtered = vendors.filter((v) => {
    if (!showInactive && !v.is_active) return false
    const q = query.trim().toLowerCase()
    const contactText = v.contacts.map((c) => `${c.name} ${c.email ?? ""}`).join(" ")
    return !q || `${v.name} ${v.code} ${contactText}`.toLowerCase().includes(q)
  })

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2 md:flex-row md:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            type="search"
            placeholder="Search vendors or contacts"
            aria-label="Search vendors or contacts"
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
              <TableHead>Ordering</TableHead>
              <TableHead className="text-right">Current products</TableHead>
              <TableHead>
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">
                  No vendors match.
                </TableCell>
              </TableRow>
            ) : (
              filtered.map((v) => {
                const [primary, ...others] = v.contacts
                return (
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
                      {primary ? (
                        <>
                          <span className="text-foreground">{primary.name}</span>
                          {primary.email ? (
                            <span className="block text-xs text-muted-foreground">{primary.email}</span>
                          ) : null}
                          {primary.phone ? (
                            <span className="block text-xs text-muted-foreground">{primary.phone}</span>
                          ) : null}
                          {others.length > 0 ? (
                            <span className="block text-xs text-muted-foreground">
                              +{others.length} more
                            </span>
                          ) : null}
                        </>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      {v.ordering_method ? (
                        <>
                          <span className="text-foreground">{ORDERING_METHOD_LABELS[v.ordering_method]}</span>
                          {v.online_account_type ? (
                            <span className="flex items-center gap-1 text-xs text-muted-foreground">
                              {ACCOUNT_TYPE_LABELS[v.online_account_type]}
                              {v.credential ? (
                                <KeyRound className="h-3 w-3" aria-label="Shared login stored" />
                              ) : null}
                            </span>
                          ) : null}
                        </>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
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
                )
              })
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

interface ContactDraft {
  key: number
  name: string
  phone: string
  email: string
}

let contactKey = 0
const blankContact = (): ContactDraft => ({ key: ++contactKey, name: "", phone: "", email: "" })

function VendorDialog({ vendor, onClose }: { vendor: Vendor | null; onClose: () => void }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [savedId, setSavedId] = useState(vendor?.id)
  const [codeTouched, setCodeTouched] = useState(Boolean(vendor))
  const [form, setForm] = useState({
    name: vendor?.name ?? "",
    code: vendor?.code ?? "",
    ordering_url: vendor?.ordering_url ?? "",
    ordering_method: vendor?.ordering_method ?? null,
    online_account_type: vendor?.online_account_type ?? null,
    account_number: vendor?.account_number ?? "",
    address: vendor?.address ?? "",
    ordering_notes: vendor?.ordering_notes ?? "",
    notes: vendor?.notes ?? "",
    is_active: vendor?.is_active ?? true,
  })
  const [contacts, setContacts] = useState<ContactDraft[]>(() =>
    vendor?.contacts.length
      ? vendor.contacts.map((c) => ({ key: ++contactKey, name: c.name, phone: c.phone ?? "", email: c.email ?? "" }))
      : [],
  )
  const hasStoredLogin = Boolean(vendor?.credential)
  const [editingLogin, setEditingLogin] = useState(!hasStoredLogin)
  const [login, setLogin] = useState({ username: "", password: "" })

  const isShared = form.ordering_method === "online" && form.online_account_type === "shared"

  const set =
    (key: "name" | "code" | "ordering_url" | "account_number" | "address" | "ordering_notes" | "notes") =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setForm((f) => ({ ...f, [key]: e.target.value }))

  const updateContact = (key: number, field: "name" | "phone" | "email", value: string) =>
    setContacts((list) => list.map((c) => (c.key === key ? { ...c, [field]: value } : c)))

  function submit(e: React.FormEvent) {
    e.preventDefault()
    const username = login.username.trim()
    if (isShared && editingLogin && username && !login.password && !hasStoredLogin) {
      toast.error("Enter the password for the shared account.")
      return
    }
    startTransition(async () => {
      const result = await saveVendor({
        id: savedId,
        ...form,
        contacts: contacts.map(({ name, phone, email }) => ({ name, phone, email })),
        credentials: isShared && editingLogin && username ? { username, password: login.password } : null,
      })
      if (result?.id) setSavedId(result.id)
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
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <form onSubmit={submit} className="flex flex-col gap-6">
          <DialogHeader>
            <DialogTitle>{vendor ? `Edit ${vendor.name}` : "Add vendor"}</DialogTitle>
            <DialogDescription>
              The company we buy from. Its two-letter code starts the Item ID of every new product sourced from it.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-4">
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
          </div>

          <section aria-labelledby="v-contacts-heading" className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h3 id="v-contacts-heading" className="text-sm font-semibold text-foreground">
                Contacts
              </h3>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setContacts((list) => [...list, blankContact()])}
                disabled={contacts.length >= MAX_VENDOR_CONTACTS}
              >
                <UserPlus className="mr-1.5 h-4 w-4" aria-hidden="true" />
                Add contact
              </Button>
            </div>
            {contacts.length === 0 ? (
              <p className="rounded-md border border-dashed border-border p-3 text-sm text-muted-foreground">
                No contacts yet. Add the sales rep or anyone else you deal with at this vendor.
              </p>
            ) : (
              <ul className="flex flex-col gap-3">
                {contacts.map((c, i) => (
                  <li key={c.key} className="rounded-md border border-border bg-muted/30 p-3">
                    <fieldset className="flex flex-col gap-3">
                      <div className="flex items-center justify-between gap-2">
                        <legend className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                          Contact {i + 1}
                        </legend>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7"
                          onClick={() => setContacts((list) => list.filter((x) => x.key !== c.key))}
                          aria-label={`Remove contact ${i + 1}${c.name ? ` (${c.name})` : ""}`}
                        >
                          <X className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      </div>
                      <div className="grid gap-3 sm:grid-cols-3">
                        <Field id={`c-${c.key}-name`} label="Name">
                          <Input
                            id={`c-${c.key}-name`}
                            required
                            maxLength={120}
                            value={c.name}
                            onChange={(e) => updateContact(c.key, "name", e.target.value)}
                          />
                        </Field>
                        <Field id={`c-${c.key}-phone`} label="Phone">
                          <Input
                            id={`c-${c.key}-phone`}
                            type="tel"
                            autoComplete="off"
                            maxLength={40}
                            value={c.phone}
                            onChange={(e) => updateContact(c.key, "phone", e.target.value)}
                          />
                        </Field>
                        <Field id={`c-${c.key}-email`} label="Email">
                          <Input
                            id={`c-${c.key}-email`}
                            type="email"
                            autoComplete="off"
                            maxLength={254}
                            value={c.email}
                            onChange={(e) => updateContact(c.key, "email", e.target.value)}
                          />
                        </Field>
                      </div>
                    </fieldset>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="v-ordering-heading" className="flex flex-col gap-4">
            <h3 id="v-ordering-heading" className="text-sm font-semibold text-foreground">
              Ordering
            </h3>
            <Field id="v-url" label="Ordering URL" hint="Where orders are placed or the vendor's purchasing page.">
              <Input
                id="v-url"
                type="url"
                inputMode="url"
                placeholder="https://"
                maxLength={300}
                value={form.ordering_url}
                onChange={set("ordering_url")}
              />
            </Field>
            <ChoiceGroup<OrderingMethod>
              legend="Ordering method"
              options={ORDERING_METHODS.map((m) => ({ value: m, label: ORDERING_METHOD_LABELS[m] }))}
              value={form.ordering_method}
              onChange={(ordering_method) =>
                setForm((f) => ({
                  ...f,
                  ordering_method,
                  online_account_type: ordering_method === "online" ? f.online_account_type : null,
                }))
              }
            />
            {form.ordering_method === "online" ? (
              <ChoiceGroup<AccountType>
                legend="Ordering site account"
                options={ACCOUNT_TYPES.map((t) => ({
                  value: t,
                  label: ACCOUNT_TYPE_LABELS[t],
                  description:
                    t === "shared"
                      ? "Everyone signs in with one login stored here."
                      : "Each person who orders needs their own login.",
                }))}
                value={form.online_account_type}
                onChange={(online_account_type) => setForm((f) => ({ ...f, online_account_type }))}
              />
            ) : null}

            {hasStoredLogin && !isShared ? (
              <p role="status" className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
                Saving will permanently delete the stored shared login for this vendor.
              </p>
            ) : null}

            {isShared ? (
              <div className="flex flex-col gap-3 rounded-md border border-border bg-muted/30 p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                    <KeyRound className="h-4 w-4" aria-hidden="true" />
                    Shared login
                  </p>
                  {hasStoredLogin ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setEditingLogin((v) => !v)
                        setLogin({ username: "", password: "" })
                      }}
                    >
                      {editingLogin ? "Keep current login" : "Replace login"}
                    </Button>
                  ) : null}
                </div>
                {editingLogin ? (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field id="v-login-user" label="Username">
                      <Input
                        id="v-login-user"
                        autoComplete="off"
                        maxLength={254}
                        value={login.username}
                        onChange={(e) => setLogin((l) => ({ ...l, username: e.target.value }))}
                      />
                    </Field>
                    <Field
                      id="v-login-pass"
                      label="Password"
                      hint={hasStoredLogin ? "Leave blank to keep the current password." : undefined}
                    >
                      <Input
                        id="v-login-pass"
                        type="password"
                        autoComplete="new-password"
                        maxLength={512}
                        value={login.password}
                        onChange={(e) => setLogin((l) => ({ ...l, password: e.target.value }))}
                      />
                    </Field>
                    <p className="text-xs leading-relaxed text-muted-foreground sm:col-span-2">
                      Encrypted in the database vault. Only admins can reveal it, and every reveal is logged.
                    </p>
                  </div>
                ) : (
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    A login is stored. Reveal it from the vendor page.
                  </p>
                )}
              </div>
            ) : null}

            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="v-account" label="Account number">
                <Input id="v-account" maxLength={80} value={form.account_number} onChange={set("account_number")} />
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
          </section>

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

function ChoiceGroup<T extends string>({
  legend,
  options,
  value,
  onChange,
}: {
  legend: string
  options: { value: T; label: string; description?: string }[]
  value: T | null
  onChange: (value: T) => void
}) {
  const name = useId()
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-sm font-medium leading-none text-foreground">{legend}</legend>
      <div className={cn("grid gap-2", options.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
        {options.map((o) => (
          <label
            key={o.value}
            className={cn(
              "flex cursor-pointer flex-col gap-0.5 rounded-md border px-3 py-2 text-sm transition-colors focus-within:ring-2 focus-within:ring-ring",
              value === o.value
                ? "border-primary bg-primary/10 text-foreground"
                : "border-border text-muted-foreground hover:text-foreground",
            )}
          >
            <span className="flex items-center gap-2">
              <input
                type="radio"
                name={name}
                value={o.value}
                checked={value === o.value}
                onChange={() => onChange(o.value)}
                className="accent-primary"
              />
              <span className="font-medium">{o.label}</span>
            </span>
            {o.description ? <span className="pl-5 text-xs leading-relaxed">{o.description}</span> : null}
          </label>
        ))}
      </div>
    </fieldset>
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
