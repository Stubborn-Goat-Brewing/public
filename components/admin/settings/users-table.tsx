"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Mail, Pencil, Plus } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { createStaffUser, resendStaffInvite, updateStaffUser } from "@/app/admin/settings/user-actions"

const COMPANY_DOMAIN = "@stubborngoatbrewing.com"

function usesGoogle(email: string) {
  return email.trim().toLowerCase().endsWith(COMPANY_DOMAIN)
}

/** A null location means the role applies at every location. */
export interface RoleAssignment {
  role_key: string
  location_id: number | null
}

export interface StaffUser {
  user_id: string
  email: string
  display_name: string | null
  is_active: boolean
  assignments: RoleAssignment[]
}

export interface RoleOption {
  key: string
  name: string
  description: string
  grants_all: boolean
  is_archived: boolean
}

export interface LocationOption {
  id: number
  name: string
}

type Editing = { mode: "new" } | { mode: "edit"; user: StaffUser } | null
/** Per selected role: every location, or the chosen location ids. */
type Scope = "all" | number[]

export function UsersTable({
  users,
  roles,
  locations,
  currentUserId,
}: {
  users: StaffUser[]
  roles: RoleOption[]
  locations: LocationOption[]
  currentUserId: string
}) {
  const [editing, setEditing] = useState<Editing>(null)
  const roleName = new Map(roles.map((r) => [r.key, r.name]))
  const roleOrder = new Map(roles.map((r, i) => [r.key, i]))
  const locationName = new Map(locations.map((l) => [l.id, l.name]))

  function summarize(assignments: RoleAssignment[]) {
    const byRole = new Map<string, (number | null)[]>()
    for (const a of assignments) byRole.set(a.role_key, [...(byRole.get(a.role_key) ?? []), a.location_id])
    return [...byRole.entries()]
      .sort(([a], [b]) => (roleOrder.get(a) ?? 999) - (roleOrder.get(b) ?? 999))
      .map(([key, locs]) => ({
        key,
        label: roleName.get(key) ?? key,
        where: locs.includes(null) ? null : locs.map((id) => locationName.get(id as number) ?? `#${id}`).join(", "),
      }))
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex justify-end">
        <Button onClick={() => setEditing({ mode: "new" })}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add user
        </Button>
      </div>

      <div className="overflow-x-auto rounded-lg border border-border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Roles</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {users.length === 0 ? (
              <TableRow>
                <TableCell colSpan={4} className="py-8 text-center text-sm text-muted-foreground">
                  No users yet.
                </TableCell>
              </TableRow>
            ) : (
              users.map((u) => (
                <TableRow key={u.user_id}>
                  <TableCell>
                    <div className="flex flex-col">
                      <span className="font-medium text-foreground">
                        {u.display_name ?? u.email}
                        {u.user_id === currentUserId ? <span className="ml-2 text-xs text-muted-foreground">(you)</span> : null}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {u.display_name ? `${u.email} · ` : ""}
                        {usesGoogle(u.email) ? "Google sign-in" : "Email code sign-in"}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell>
                    <ul className="flex flex-wrap gap-1.5">
                      {summarize(u.assignments).map((r) => (
                        <li
                          key={r.key}
                          className="rounded-full border border-border bg-secondary px-2 py-0.5 text-xs font-medium text-secondary-foreground"
                        >
                          {r.label}
                          {r.where ? <span className="font-normal text-muted-foreground">{` · ${r.where}`}</span> : null}
                        </li>
                      ))}
                    </ul>
                  </TableCell>
                  <TableCell>
                    <span
                      className={
                        u.is_active
                          ? "rounded-full bg-primary/15 px-2 py-0.5 text-xs font-medium text-primary"
                          : "rounded-full border border-border bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground"
                      }
                    >
                      {u.is_active ? "Active" : "Deactivated"}
                    </span>
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end gap-1">
                      <Button size="icon" variant="ghost" onClick={() => setEditing({ mode: "edit", user: u })} aria-label={`Edit ${u.email}`}>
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
        <UserDialog
          key={editing.mode === "new" ? "new" : editing.user.user_id}
          user={editing.mode === "edit" ? editing.user : null}
          roles={roles}
          locations={locations}
          isSelf={editing.mode === "edit" && editing.user.user_id === currentUserId}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  )
}

function toScopes(assignments: RoleAssignment[]): Record<string, Scope> {
  const scopes: Record<string, Scope> = {}
  for (const a of assignments) {
    const current = scopes[a.role_key]
    if (a.location_id === null || current === "all") scopes[a.role_key] = "all"
    else scopes[a.role_key] = [...(current ?? []), a.location_id]
  }
  return scopes
}

function toAssignments(scopes: Record<string, Scope>): RoleAssignment[] {
  return Object.entries(scopes).flatMap(([role_key, scope]): RoleAssignment[] =>
    scope === "all" ? [{ role_key, location_id: null }] : scope.map((location_id) => ({ role_key, location_id })),
  )
}

function UserDialog({
  user,
  roles,
  locations,
  isSelf,
  onClose,
}: {
  user: StaffUser | null
  roles: RoleOption[]
  locations: LocationOption[]
  isSelf: boolean
  onClose: () => void
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [inviting, startInvite] = useTransition()
  const [email, setEmail] = useState(user?.email ?? "")
  const [name, setName] = useState(user?.display_name ?? "")
  const [isActive, setIsActive] = useState(user?.is_active ?? true)
  const [scopes, setScopes] = useState<Record<string, Scope>>(() => toScopes(user?.assignments ?? []))

  const adminKeys = new Set(roles.filter((r) => r.grants_all).map((r) => r.key))
  const isAdmin = Object.keys(scopes).some((k) => adminKeys.has(k))
  const wasSelfAdmin = isSelf && (user?.assignments ?? []).some((a) => adminKeys.has(a.role_key))
  // Archived roles stay visible only for people who still hold them, so they can be removed.
  const shownRoles = roles.filter((r) => !r.is_archived || r.key in scopes)
  const hasEmptyScope = Object.values(scopes).some((s) => s !== "all" && s.length === 0)
  const multiLocation = locations.length > 1

  function toggleRole(key: string, on: boolean) {
    setScopes((s) => {
      const next = { ...s }
      if (on) next[key] = "all"
      else delete next[key]
      return next
    })
  }

  function setScope(key: string, scope: Scope) {
    setScopes((s) => ({ ...s, [key]: scope }))
  }

  function toggleLocation(key: string, id: number, on: boolean) {
    setScopes((s) => {
      const current = s[key]
      const list = current === "all" || !current ? [] : current
      return { ...s, [key]: on ? [...list, id] : list.filter((l) => l !== id) }
    })
  }

  function submit(e: React.FormEvent) {
    e.preventDefault()
    const assignments = toAssignments(scopes)
    startTransition(async () => {
      const result = user
        ? await updateStaffUser({ user_id: user.user_id, display_name: name, is_active: isActive, assignments })
        : await createStaffUser({ email, display_name: name, assignments })
      if (!result.ok) {
        toast.error(result.error ?? "Could not save user.")
        return
      }
      toast.success(result.message ?? (user ? "User updated." : "User added."))
      onClose()
      router.refresh()
    })
  }

  function resendInvite() {
    if (!user) return
    startInvite(async () => {
      const result = await resendStaffInvite(user.user_id)
      if (result.ok) toast.success(result.message ?? "Invite sent.")
      else toast.error(result.error ?? "Could not send the invite.")
    })
  }

  const newEmailUsesCode = !user && email.includes("@") && !usesGoogle(email)
  const canInvite = !!user && user.is_active && !usesGoogle(user.email)

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{user ? `Edit ${user.display_name ?? user.email}` : "Add user"}</DialogTitle>
            <DialogDescription>
              {user
                ? "Change this person's name, roles, or access."
                : "Company accounts sign in with Google. Anyone else gets an email invite and signs in with a code we email them."}
            </DialogDescription>
          </DialogHeader>

          {user ? null : (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="user-email">Email</Label>
              <Input
                id="user-email"
                type="email"
                required
                autoComplete="off"
                maxLength={254}
                value={email}
                aria-describedby="user-email-hint"
                onChange={(e) => setEmail(e.target.value)}
              />
              <p id="user-email-hint" className="text-xs leading-relaxed text-muted-foreground">
                {newEmailUsesCode
                  ? "Not a company address, so we'll email them an invite. They'll sign in with an emailed code."
                  : `${COMPANY_DOMAIN} addresses sign in with Google.`}
              </p>
            </div>
          )}

          {canInvite ? (
            <div className="flex items-center justify-between gap-3 rounded-md border border-border p-3">
              <p className="text-xs leading-relaxed text-muted-foreground">
                Signs in with an emailed code. Send the invite again if they can&apos;t find it.
              </p>
              <Button type="button" variant="outline" size="sm" onClick={resendInvite} disabled={inviting}>
                <Mail className="h-4 w-4" aria-hidden="true" />
                {inviting ? "Sending..." : "Send invite again"}
              </Button>
            </div>
          ) : null}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="user-name">Name</Label>
            <Input id="user-name" maxLength={120} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
          </div>

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium text-foreground">Roles</legend>
            {shownRoles.map((r) => {
              const scope = scopes[r.key]
              const checked = scope !== undefined
              const coveredByAdmin = isAdmin && !r.grants_all
              const lockedSelf = wasSelfAdmin && r.grants_all
              const inputId = `role-${r.key}`
              return (
                <div key={r.key} className="flex flex-col gap-3 rounded-md border border-border p-3 has-[:checked]:border-primary">
                  <label htmlFor={inputId} className="flex cursor-pointer items-start gap-3">
                    <input
                      id={inputId}
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 accent-primary"
                      checked={checked}
                      disabled={lockedSelf}
                      onChange={(e) => toggleRole(r.key, e.target.checked)}
                    />
                    <span className="flex flex-col gap-0.5">
                      <span className="text-sm font-medium text-foreground">
                        {r.name}
                        {r.is_archived ? <span className="ml-2 text-xs font-normal text-muted-foreground">(archived)</span> : null}
                      </span>
                      <span className="text-xs leading-relaxed text-muted-foreground">
                        {coveredByAdmin ? "Already included with System Administrator." : r.description}
                      </span>
                    </span>
                  </label>

                  {checked && multiLocation && !r.grants_all ? (
                    <div className="ml-7 flex flex-col gap-2" role="group" aria-label={`Where ${r.name} applies`}>
                      <div className="flex flex-wrap gap-2">
                        <ScopeButton active={scope === "all"} onClick={() => setScope(r.key, "all")}>
                          All locations
                        </ScopeButton>
                        <ScopeButton active={scope !== "all"} onClick={() => scope === "all" && setScope(r.key, [])}>
                          Only some
                        </ScopeButton>
                      </div>
                      {scope !== "all" ? (
                        <div className="flex flex-wrap gap-x-4 gap-y-2">
                          {locations.map((l) => (
                            <label key={l.id} className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
                              <input
                                type="checkbox"
                                className="h-4 w-4 accent-primary"
                                checked={scope.includes(l.id)}
                                onChange={(e) => toggleLocation(r.key, l.id, e.target.checked)}
                              />
                              {l.name}
                            </label>
                          ))}
                          {scope.length === 0 ? (
                            <p className="w-full text-xs text-destructive">Pick at least one location.</p>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              )
            })}
          </fieldset>

          {user ? (
            <div className="flex items-center justify-between gap-3 rounded-md border border-border p-3">
              <div>
                <Label htmlFor="user-active">Active</Label>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {isSelf ? "You can't deactivate your own account." : "Deactivated users can no longer sign in."}
                </p>
              </div>
              <Switch id="user-active" checked={isActive} disabled={isSelf} onCheckedChange={setIsActive} />
            </div>
          ) : null}

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || Object.keys(scopes).length === 0 || hasEmptyScope}>
              {pending ? "Saving..." : user ? "Save changes" : "Add user"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function ScopeButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={
        active
          ? "rounded-full border border-primary bg-primary/15 px-3 py-1 text-xs font-medium text-primary"
          : "rounded-full border border-border px-3 py-1 text-xs font-medium text-muted-foreground hover:text-foreground"
      }
    >
      {children}
    </button>
  )
}
