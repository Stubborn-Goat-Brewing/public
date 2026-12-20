"use client"

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { staffName, type StaffOption } from "@/lib/inventory/routines"
import { cn } from "@/lib/utils"

const NONE = "__none"

/** Picks a staff member; `noneLabel` names the empty choice (e.g. "Unassigned" or "Default: Sam"). */
export function AssigneeSelect({
  id,
  value,
  staff,
  onChange,
  noneLabel = "Unassigned",
  ariaLabel,
  disabled,
  className,
}: {
  id?: string
  value: string | null
  staff: StaffOption[]
  onChange: (userId: string | null) => void
  noneLabel?: string
  ariaLabel?: string
  disabled?: boolean
  className?: string
}) {
  // Keep a since-deactivated assignee visible instead of silently showing the empty choice.
  const known = value === null || staff.some((s) => s.user_id === value)
  return (
    <Select value={value ?? NONE} onValueChange={(v) => onChange(v === NONE ? null : v)} disabled={disabled}>
      <SelectTrigger id={id} aria-label={ariaLabel} className={cn("w-full", className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE}>{noneLabel}</SelectItem>
        {known ? null : <SelectItem value={value!}>Former staff member</SelectItem>}
        {staff.map((s) => (
          <SelectItem key={s.user_id} value={s.user_id}>
            {staffName(s)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
