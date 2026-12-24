"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Archive, ArchiveRestore, Pencil, Plus } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { saveRole, setRoleArchived } from "@/app/admin/settings/role-actions"

export interface RoleRecord {
  key: string
  name: string
  description: string
  grants_all: boolean
  source: "system" | "toast"
  is_archived: boolean
  needs_review: boolean
  permissions: string[]
  people: number
}

export interface PermissionOption {
  key: string
  label: string
  description: string
}

const badge = "rounded-full border border-border px-2 py-0.5 text-xs font-medium"

export function RolesTable({ roles, permissions }: { roles: RoleRecord[]; permissions: PermissionOption[] }) {
  const router = useRouter()
  const [editing, setEditing] = useState<RoleRecord | "new" | null>(null)
  const [showArchived, setShowArchived] = useState(false)
  const [pending, startTransition] = useTransition()
  const permLabel = new Map(permissions.map((p) => [p.key, p.label]))
  const archivedCount = roles.filter((r) => r.is_archived).length
  const visible = roles.filter((r) => showArchived || !r.is_archived)

  function archive(role: RoleRecord, archived: boolean) {
    startTransition(async () => {
      const result = await setRoleArchived({ key: role.key, archived })
      if (!result.ok) {
        toast.error(result.error ?? "Could not update role.")
        return
      }
      toast.success(archived ? `${role.name} archived. People who had it lose its access.` : `${role.name} restored.`)
      router.refresh()
    })
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {archivedCount > 0 ? (
          <label className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
            <input
              type="checkbox"
              className="h-4 w-4 accent-primary"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
            />
            {`Show archived (${archivedCount})`}
          </label>
        ) : (
          <span />
        )}
        <Button onClick={() => setEditing("new")}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add role
        </Button>
      </div>

      <div className="overflow-x-auto rounded-lg border border-border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Role</TableHead>
              <TableHead>Can do</TableHead>
              <TableHead className="text-right">People</TableHead>
              <TableHead>
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.map((r) => (
              <TableRow key={r.key} className={r.is_archived ? "opacity-60" : undefined}>
                <TableCell className="align-top">
                  <div className="flex flex-col gap-1">
                    <span className="flex flex-wrap items-center gap-2 font-medium text-foreground">
                      {r.name}
                      {r.source === "toast" ? <span className={`${badge} text-muted-foreground`}>From Toast</span> : null}
                      {r.needs_review ? <span className={`${badge} border-primary text-primary`}>Needs review</span> : null}
                      {r.is_archived ? <span className={`${badge} text-muted-foreground`}>Archived</span> : null}
                    </span>
                    {r.description ? (
                      <span className="max-w-sm text-pretty text-xs leading-relaxed text-muted-foreground">{r.description}</span>
                    ) : null}
                  </div>
                </TableCell>
                <TableCell className="align-top">
                  {r.grants_all ? (
                    <span className="text-sm text-foreground">Everything, at every location</span>
                  ) : r.permissions.length === 0 ? (
                    <span className="text-sm text-muted-foreground">No access yet</span>
                  ) : (
                    <ul className="flex max-w-md flex-wrap gap-1.5">
                      {permissions
                        .filter((p) => r.permissions.includes(p.key))
                        .map((p) => (
                          <li key={p.key} className="rounded-full bg-secondary px-2 py-0.5 text-xs text-secondary-foreground">
                            {permLabel.get(p.key)}
                          </li>
                        ))}
                    </ul>
                  )}
                </TableCell>
                <TableCell className="text-right align-top tabular-nums text-foreground">{r.people}</TableCell>
                <TableCell className="align-top">
                  <div className="flex justify-end gap-1">
                    <Button size="icon" variant="ghost" onClick={() => setEditing(r)} aria-label={`Edit ${r.name}`}>
                      <Pencil className="h-4 w-4" aria-hidden="true" />
                    </Button>
                    {r.grants_all ? null : (
                      <Button
                        size="icon"
                        variant="ghost"
                        disabled={pending}
                        onClick={() => archive(r, !r.is_archived)}
                        aria-label={r.is_archived ? `Restore ${r.name}` : `Archive ${r.name}`}
                      >
                        {r.is_archived ? (
                          <ArchiveRestore className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <Archive className="h-4 w-4" aria-hidden="true" />
                        )}
                      </Button>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {editing ? (
        <RoleDialog
          key={editing === "new" ? "new" : editing.key}
          role={editing === "new" ? null : editing}
          permissions={permissions}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  )
}

function RoleDialog({
  role,
  permissions,
  onClose,
}: {
  role: RoleRecord | null
  permissions: PermissionOption[]
  onClose: () => void
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [name, setName] = useState(role?.name ?? "")
  const [description, setDescription] = useState(role?.description ?? "")
  const [selected, setSelected] = useState<string[]>(role?.permissions ?? [])
  const nameLocked = role?.source === "toast"
  const fullAccess = Boolean(role?.grants_all)

  function toggle(key: string, on: boolean) {
    setSelected((s) => (on ? [...s, key] : s.filter((k) => k !== key)))
  }

  function submit(e: React.FormEvent) {
    e.preventDefault()
    startTransition(async () => {
      const result = await saveRole({ key: role?.key ?? null, name, description, permissions: selected })
      if (!result.ok) {
        toast.error(result.error ?? "Could not save role.")
        return
      }
      toast.success(role ? "Role updated." : "Role added. Give it to people on the Users page.")
      onClose()
      router.refresh()
    })
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{role ? `Edit ${role.name}` : "Add role"}</DialogTitle>
            <DialogDescription>
              {fullAccess
                ? "System Administrator always has full access. You can change its description."
                : "Choose what people with this role can do."}
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="role-name">Name</Label>
            <Input
              id="role-name"
              required
              maxLength={80}
              autoComplete="off"
              value={name}
              disabled={nameLocked}
              aria-describedby={nameLocked ? "role-name-help" : undefined}
              onChange={(e) => setName(e.target.value)}
            />
            {nameLocked ? (
              <p id="role-name-help" className="text-xs text-muted-foreground">
                This job name comes from Toast. Rename it there.
              </p>
            ) : null}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="role-description">Description</Label>
            <textarea
              id="role-description"
              rows={2}
              maxLength={300}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="rounded-md border border-input bg-background px-3 py-2 text-sm leading-relaxed text-foreground"
            />
          </div>

          {fullAccess ? null : (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-medium text-foreground">Permissions</legend>
              {permissions.map((p) => (
                <label
                  key={p.key}
                  className="flex cursor-pointer items-start gap-3 rounded-md border border-border p-3 has-[:checked]:border-primary"
                >
                  <input
                    type="checkbox"
                    className="mt-0.5 h-4 w-4 accent-primary"
                    checked={selected.includes(p.key)}
                    onChange={(e) => toggle(p.key, e.target.checked)}
                  />
                  <span className="flex flex-col gap-0.5">
                    <span className="text-sm font-medium text-foreground">{p.label}</span>
                    <span className="text-xs leading-relaxed text-muted-foreground">{p.description}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? "Saving..." : role ? "Save changes" : "Add role"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
