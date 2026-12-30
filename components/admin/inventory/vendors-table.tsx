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
  CONTACT_ROLE_LABELS,
  CONTACT_ROLES,
  MAX_VENDOR_CONTACTS,
  ORDERING_METHOD_LABELS,
  ORDERING_METHODS,
  vendorTypeLabel,
  type AccountType,
  type ContactRole,
  type OrderingMethod,
  type Vendor,
} from "@/lib/inventory/vendors"
import { cn } from "@/lib/utils"

export type { Vendor }
export type VendorWithCounts = Vendor & { product_count: number }

type TypeFilter = "all" | "products" | "services"

export function VendorsTable({ vendors }: { vendors: VendorWithCounts[] }) {
  const [query, setQuery] = useState("")
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all")
  const [showInactive, setShowInactive] = useState(false)
  const [editing, setEditing] = useState<Vendor | "new" | null>(null)

  const filtered = vendors.filter((v) => {
    if (!showInactive && !v.is_active) return false
    if (typeFilter === "products" && !v.provides_products) return false
    if (typeFilter === "services" && !v.provides_services) return false
    const q = query.trim().toLowerCase()
    if (!q) return true
    const contactText = v.contacts.map((c) => `${c.name} ${c.company ?? ""} ${c.email ?? ""} ${c.phone ?? ""}`).join(" ")
    return `${v.name} ${v.code} ${v.email ?? ""} ${v.phone ?? ""} ${contactText}`.toLowerCase().includes(q)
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
        <div role="group" aria-label="Vendor type" className="flex rounded-md border border-border p-0.5">
          {(["all", "products", "services"] as const).map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={typeFilter === t}
              onClick={() => setTypeFilter(t)}
              className={cn(
                "rounded px-3 py-1 text-sm transition-colors",
                typeFilter === t ? "bg-secondary font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t === "all" ? "All" : t === "products" ? "Products" : "Services"}
            </button>
          ))}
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
                      <span className="block text-xs text-muted-foreground">{vendorTypeLabel(v)}</span>
                    </TableCell>
                    <TableCell className="font-mono">{v.code}</TableCell>
                    <TableCell>
                      {primary ? (
                        <>
                          <span className="text-foreground">{primary.name}</span>
                          {primary.roles.length > 0 ? (
                            <span className="block text-xs text-muted-foreground">
                              {primary.roles.map((r) => CONTACT_ROLE_LABELS[r]).join(", ")}
                            </span>
                          ) : null}
                          {primary.email ? (
                            <span className="block text-xs text-muted-foreground">{primary.email}</span>
                          ) : null}
                          {primary.phone ? (
                            <span className="block text-xs text-muted-foreground">{primary.phone}</span>
                          ) : null}
                          {others.length > 0 ? (
                            <span className="block text-xs text-muted-foreground">+{others.length} more</span>
                          ) : null}
                        </>
                      ) : v.phone || v.email ? (
                        <>
                          {v.email ? <span className="block text-xs text-muted-foreground">{v.email}</span> : null}
                          {v.phone ? <span className="block text-xs text-muted-foreground">{v.phone}</span> : null}
                        </>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      {v.provides_products && v.ordering_method ? (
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
  title: string
  company: string
  phone: string
  email: string
  roles: ContactRole[]
}

type ContactTextField = "name" | "title" | "company" | "phone" | "email"

let contactKey = 0
const blankContact = (roles: ContactRole[]): ContactDraft => ({
  key: ++contactKey,
  name: "",
  title: "",
  company: "",
  phone: "",
  email: "",
  roles,
})

type TextField =
  | "name"
  | "code"
  | "website"
  | "phone"
  | "email"
  | "ordering_url"
  | "account_number"
  | "address"
  | "ordering_notes"
  | "notes"

function VendorDialog({ vendor, onClose }: { vendor: Vendor | null; onClose: () => void }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [savedId, setSavedId] = useState(vendor?.id)
  const [codeTouched, setCodeTouched] = useState(Boolean(vendor))
  const [form, setForm] = useState({
    name: vendor?.name ?? "",
    code: vendor?.code ?? "",
    website: vendor?.website ?? "",
    phone: vendor?.phone ?? "",
    email: vendor?.email ?? "",
    provides_products: vendor?.provides_products ?? true,
    provides_services: vendor?.provides_services ?? false,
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
    (vendor?.contacts ?? []).map((c) => ({
      key: ++contactKey,
      name: c.name,
      title: c.title ?? "",
      company: c.company ?? "",
      phone: c.phone ?? "",
      email: c.email ?? "",
      roles: c.roles,
    })),
  )
  const hasStoredLogin = Boolean(vendor?.credential)
  const [editingLogin, setEditingLogin] = useState(!hasStoredLogin)
  const [login, setLogin] = useState({ username: "", password: "" })

  const isOnline = form.provides_products && form.ordering_method === "online"
  const isShared = isOnline && form.online_account_type === "shared"

  const set = (key: TextField) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }))

  const updateContact = (key: number, field: ContactTextField, value: string) =>
    setContacts((list) => list.map((c) => (c.key === key ? { ...c, [field]: value } : c)))

  const toggleRole = (key: number, role: ContactRole) =>
    setContacts((list) =>
      list.map((c) =>
        c.key === key
          ? { ...c, roles: c.roles.includes(role) ? c.roles.filter((r) => r !== role) : [...c.roles, role] }
          : c,
      ),
    )

  function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!form.provides_products && !form.provides_services) {
      toast.error("Choose whether this vendor supplies products, provides services, or both.")
      return
    }
    const username = login.username.trim()
    if (isShared && editingLogin && username && !login.password && !hasStoredLogin) {
      toast.error("Enter the password for the shared account.")
      return
    }
    startTransition(async () => {
      const result = await saveVendor({
        id: savedId,
        ...form,
        contacts: contacts.map(({ name, title, company, phone, email, roles }) => ({
          name,
          title,
          company,
          phone,
          email,
          roles,
        })),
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
        <form onSubmit={submit} className="flex flex-col gap-8">
          <DialogHeader>
            <DialogTitle>{vendor ? `Edit ${vendor.name}` : "Add vendor"}</DialogTitle>
            <DialogDescription>
              A company we buy products from or contract services with. Only the name is required.
            </DialogDescription>
          </DialogHeader>

          <section aria-labelledby="v-details-heading" className="flex flex-col gap-4">
            <SectionHeading id="v-details-heading">Vendor</SectionHeading>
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
              <p className="-mt-2 text-xs leading-relaxed text-muted-foreground sm:col-span-2">
                The code starts the Item ID of every product sourced from this vendor.
                {vendor ? " Changing it affects new Item IDs only." : ""}
              </p>
            </div>

            <fieldset className="flex flex-col gap-1.5">
              <legend className="mb-1.5 text-sm font-medium leading-none text-foreground">What they do</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                <CheckCard
                  label="Supplies products"
                  description="We order bar or kitchen products from them."
                  checked={form.provides_products}
                  onChange={(provides_products) => setForm((f) => ({ ...f, provides_products }))}
                />
                <CheckCard
                  label="Provides services"
                  description="Contracted work, like grease trap cleaning."
                  checked={form.provides_services}
                  onChange={(provides_services) => setForm((f) => ({ ...f, provides_services }))}
                />
              </div>
            </fieldset>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="v-website" label="Website" className="sm:col-span-2">
                <Input
                  id="v-website"
                  type="url"
                  inputMode="url"
                  placeholder="https://"
                  maxLength={300}
                  value={form.website}
                  onChange={set("website")}
                />
              </Field>
              <Field id="v-phone" label="Main phone">
                <Input id="v-phone" type="tel" autoComplete="off" maxLength={40} value={form.phone} onChange={set("phone")} />
              </Field>
              <Field id="v-email" label="Main email">
                <Input id="v-email" type="email" autoComplete="off" maxLength={254} value={form.email} onChange={set("email")} />
              </Field>
              <Field id="v-address" label="Address" className="sm:col-span-2">
                <Textarea id="v-address" rows={2} maxLength={500} value={form.address} onChange={set("address")} />
              </Field>
              <Field id="v-notes" label="Vendor notes" className="sm:col-span-2">
                <Textarea id="v-notes" rows={2} maxLength={2000} value={form.notes} onChange={set("notes")} />
              </Field>
            </div>
          </section>

          <section aria-labelledby="v-contacts-heading" className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <SectionHeading id="v-contacts-heading">Contacts</SectionHeading>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setContacts((list) => [...list, blankContact(form.provides_products && list.length === 0 ? ["ordering"] : [])])
                }
                disabled={contacts.length >= MAX_VENDOR_CONTACTS}
              >
                <UserPlus className="mr-1.5 h-4 w-4" aria-hidden="true" />
                Add contact
              </Button>
            </div>
            {contacts.length === 0 ? (
              <p className="rounded-md border border-dashed border-border p-3 text-sm leading-relaxed text-muted-foreground">
                No contacts yet. Add the people you deal with, including outside sales reps you order through.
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
                      <div className="grid gap-3 sm:grid-cols-2">
                        <Field id={`c-${c.key}-name`} label="Name">
                          <Input
                            id={`c-${c.key}-name`}
                            required
                            maxLength={120}
                            value={c.name}
                            onChange={(e) => updateContact(c.key, "name", e.target.value)}
                          />
                        </Field>
                        <Field id={`c-${c.key}-title`} label="Title">
                          <Input
                            id={`c-${c.key}-title`}
                            maxLength={120}
                            value={c.title}
                            onChange={(e) => updateContact(c.key, "title", e.target.value)}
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
                        <Field
                          id={`c-${c.key}-company`}
                          label="Company"
                          className="sm:col-span-2"
                          hint="Only if they work for someone else, like a distributor or sales agency."
                        >
                          <Input
                            id={`c-${c.key}-company`}
                            maxLength={120}
                            value={c.company}
                            onChange={(e) => updateContact(c.key, "company", e.target.value)}
                          />
                        </Field>
                      </div>
                      <RoleToggles roles={c.roles} onToggle={(role) => toggleRole(c.key, role)} />
                    </fieldset>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {form.provides_products ? (
            <section aria-labelledby="v-ordering-heading" className="flex flex-col gap-4">
              <div className="flex flex-col gap-1">
                <SectionHeading id="v-ordering-heading">Ordering</SectionHeading>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  How we place orders. Tag the people we order through as Ordering contacts above.
                </p>
              </div>
              <ChoiceGroup<OrderingMethod>
                legend="Ordering method"
                options={ORDERING_METHODS.map((m) => ({ value: m, label: ORDERING_METHOD_LABELS[m] }))}
                value={form.ordering_method}
                onChange={(ordering_method) => setForm((f) => ({ ...f, ordering_method }))}
              />

              {isOnline ? (
                <>
                  <Field id="v-url" label="Ordering site">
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
                </>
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
                <Field
                  id="v-ordering"
                  label="Ordering notes"
                  className="sm:col-span-2"
                  hint="Order days, minimums, delivery windows, how the rep prefers to be reached."
                >
                  <Textarea id="v-ordering" rows={3} maxLength={1000} value={form.ordering_notes} onChange={set("ordering_notes")} />
                </Field>
              </div>
            </section>
          ) : hasStoredLogin ? (
            <p role="status" className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
              Saving will permanently delete the stored shared ordering login for this vendor.
            </p>
          ) : null}

          <div className="flex items-center gap-2">
            <Switch
              id="v-active"
              checked={form.is_active}
              onCheckedChange={(checked) => setForm((f) => ({ ...f, is_active: checked }))}
            />
            <Label htmlFor="v-active">Active</Label>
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

function SectionHeading({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <h3 id={id} className="text-sm font-semibold text-foreground">
      {children}
    </h3>
  )
}

function CheckCard({
  label,
  description,
  checked,
  onChange,
}: {
  label: string
  description: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <label
      className={cn(
        "flex cursor-pointer flex-col gap-0.5 rounded-md border px-3 py-2 text-sm transition-colors focus-within:ring-2 focus-within:ring-ring",
        checked ? "border-primary bg-primary/10 text-foreground" : "border-border text-muted-foreground hover:text-foreground",
      )}
    >
      <span className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          className="accent-primary"
        />
        <span className="font-medium">{label}</span>
      </span>
      <span className="pl-5 text-xs leading-relaxed">{description}</span>
    </label>
  )
}

function RoleToggles({ roles, onToggle }: { roles: ContactRole[]; onToggle: (role: ContactRole) => void }) {
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-sm font-medium leading-none text-foreground">Roles</legend>
      <div className="flex flex-wrap gap-1.5">
        {CONTACT_ROLES.map((role) => {
          const on = roles.includes(role)
          return (
            <label
              key={role}
              className={cn(
                "flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors focus-within:ring-2 focus-within:ring-ring",
                on ? "border-primary bg-primary/10 font-medium text-foreground" : "border-border text-muted-foreground hover:text-foreground",
              )}
            >
              <input type="checkbox" checked={on} onChange={() => onToggle(role)} className="sr-only" />
              {CONTACT_ROLE_LABELS[role]}
            </label>
          )
        })}
      </div>
    </fieldset>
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
      <div
        className={cn(
          "grid gap-2",
          options.length === 4 ? "grid-cols-2 sm:grid-cols-4" : options.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2",
        )}
      >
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
