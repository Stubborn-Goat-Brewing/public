"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { KeyRound, Pencil, Plus } from "lucide-react"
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
import { createStaffUser, resetStaffPassword, updateStaffUser } from "@/app/admin/settings/user-actions"

export interface StaffUser {
  user_id: string
  email: string
  display_name: string | null
  is_active: boolean
  roles: string[]
}

export interface RoleOption {
  key: string
  name: string
  description: string
}

type Editing = { mode: "new" } | { mode: "edit"; user: StaffUser } | { mode: "password"; user: StaffUser } | null

export function UsersTable({
  users,
  roles,
  currentUserId,
}: {
  users: StaffUser[]
  roles: RoleOption[]
  currentUserId: string
}) {
  const [editing, setEditing] = useState<Editing>(null)
  const roleName = new Map(roles.map((r) => [r.key, r.name]))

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
                      {u.display_name ? <span className="text-xs text-muted-foreground">{u.email}</span> : null}
                    </div>
                  </TableCell>
                  <TableCell>
                    <ul className="flex flex-wrap gap-1.5">
                      {u.roles.map((r) => (
                        <li key={r} className="rounded-full border border-border bg-secondary px-2 py-0.5 text-xs font-medium text-secondary-foreground">
                          {roleName.get(r) ?? r}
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
                      <Button
                        size="icon"
                        variant="ghost"
                        onClick={() => setEditing({ mode: "password", user: u })}
                        aria-label={`Reset password for ${u.email}`}
                      >
                        <KeyRound className="h-4 w-4" aria-hidden="true" />
                      </Button>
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

      {editing?.mode === "password" ? (
        <PasswordDialog key={`pw-${editing.user.user_id}`} user={editing.user} onClose={() => setEditing(null)} />
      ) : editing ? (
        <UserDialog
          key={editing.mode === "new" ? "new" : editing.user.user_id}
          user={editing.mode === "edit" ? editing.user : null}
          roles={roles}
          isSelf={editing.mode === "edit" && editing.user.user_id === currentUserId}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  )
}

function UserDialog({
  user,
  roles,
  isSelf,
  onClose,
}: {
  user: StaffUser | null
  roles: RoleOption[]
  isSelf: boolean
  onClose: () => void
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [email, setEmail] = useState(user?.email ?? "")
  const [name, setName] = useState(user?.display_name ?? "")
  const [password, setPassword] = useState("")
  const [isActive, setIsActive] = useState(user?.is_active ?? true)
  const [selected, setSelected] = useState<string[]>(user?.roles ?? [])

  const isAdmin = selected.includes("system_admin")

  function toggle(key: string, on: boolean) {
    setSelected((s) => (on ? [...s, key] : s.filter((k) => k !== key)))
  }

  function submit(e: React.FormEvent) {
    e.preventDefault()
    startTransition(async () => {
      const result = user
        ? await updateStaffUser({ user_id: user.user_id, display_name: name, is_active: isActive, roles: selected })
        : await createStaffUser({ email, display_name: name, roles: selected, password })
      if (!result.ok) {
        toast.error(result.error ?? "Could not save user.")
        return
      }
      toast.success(
        user
          ? "User updated."
          : password
            ? "User added. Share the temporary password with them."
            : "User added. They can sign in with Google.",
      )
      onClose()
      router.refresh()
    })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{user ? `Edit ${user.display_name ?? user.email}` : "Add user"}</DialogTitle>
            <DialogDescription>
              {user
                ? "Change this person's name, roles, or access."
                : "Gives a @stubborngoatbrewing.com Workspace account access. They sign in with Google."}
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
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="user-name">Name</Label>
            <Input id="user-name" maxLength={120} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          {user ? null : (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="user-password">Temporary password (optional)</Label>
              <Input
                id="user-password"
                type="password"
                minLength={10}
                maxLength={72}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Leave blank for Google sign-in only. Otherwise at least 10 characters.
              </p>
            </div>
          )}

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium text-foreground">Roles</legend>
            {roles.map((r) => {
              const checked = selected.includes(r.key)
              const coveredByAdmin = isAdmin && r.key !== "system_admin"
              const lockedSelf = isSelf && r.key === "system_admin" && user?.roles.includes("system_admin")
              return (
                <label
                  key={r.key}
                  className="flex cursor-pointer items-start gap-3 rounded-md border border-border p-3 has-[:checked]:border-primary"
                >
                  <input
                    type="checkbox"
                    className="mt-0.5 h-4 w-4 accent-primary"
                    checked={checked}
                    disabled={Boolean(lockedSelf)}
                    onChange={(e) => toggle(r.key, e.target.checked)}
                  />
                  <span className="flex flex-col gap-0.5">
                    <span className="text-sm font-medium text-foreground">{r.name}</span>
                    <span className="text-xs leading-relaxed text-muted-foreground">
                      {coveredByAdmin ? "Already included with System Administrator." : r.description}
                    </span>
                  </span>
                </label>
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
            <Button type="submit" disabled={pending || selected.length === 0}>
              {pending ? "Saving..." : user ? "Save changes" : "Add user"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function PasswordDialog({ user, onClose }: { user: StaffUser; onClose: () => void }) {
  const [pending, startTransition] = useTransition()
  const [password, setPassword] = useState("")

  function submit(e: React.FormEvent) {
    e.preventDefault()
    startTransition(async () => {
      const result = await resetStaffPassword({ user_id: user.user_id, password })
      if (!result.ok) {
        toast.error(result.error ?? "Could not reset password.")
        return
      }
      toast.success("Password reset. Share the new temporary password with them.")
      onClose()
    })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Reset password</DialogTitle>
            <DialogDescription>Set a new temporary password for {user.display_name ?? user.email}.</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="reset-password">New temporary password</Label>
            <Input
              id="reset-password"
              type="password"
              required
              minLength={10}
              maxLength={72}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">At least 10 characters.</p>
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? "Saving..." : "Reset password"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
