"use client"

import { useMemo, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { completeCheck } from "@/app/admin/inventory/routine-actions"
import { CHECK_STATUSES, CHECK_STATUS_LABELS, type CheckStatus } from "@/lib/inventory/routines"
import { cn } from "@/lib/utils"

export interface ChecklistItem {
  productId: string
  areaId: string | null
  label: string
  detail: string
  group: string
  groupOrder: number
  status: CheckStatus | null
  notes: string
}

type Mark = { status: CheckStatus | null; notes: string }

const keyOf = (i: { productId: string; areaId: string | null }) => `${i.productId}:${i.areaId ?? ""}`

const STATUS_STYLES: Record<CheckStatus, string> = {
  ok: "data-[on=true]:border-primary data-[on=true]:bg-primary data-[on=true]:text-primary-foreground",
  low: "data-[on=true]:border-accent data-[on=true]:bg-accent data-[on=true]:text-accent-foreground",
  out: "data-[on=true]:border-destructive data-[on=true]:bg-destructive data-[on=true]:text-destructive-foreground",
  issue: "data-[on=true]:border-foreground data-[on=true]:bg-foreground data-[on=true]:text-background",
}

export function ChecklistRunner({ runId, items, readOnly }: { runId: string; items: ChecklistItem[]; readOnly: boolean }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [marks, setMarks] = useState<Record<string, Mark>>(() =>
    Object.fromEntries(items.map((i) => [keyOf(i), { status: i.status, notes: i.notes }])),
  )

  const groups = useMemo(() => {
    const out: { name: string; items: ChecklistItem[] }[] = []
    for (const item of items) {
      const last = out.at(-1)
      if (last?.name === item.group) last.items.push(item)
      else out.push({ name: item.group, items: [item] })
    }
    return out
  }, [items])

  const values = Object.values(marks)
  const marked = values.filter((m) => m.status).length
  const flagged = values.filter((m) => m.status && m.status !== "ok").length

  const update = (key: string, patch: Partial<Mark>) => setMarks((m) => ({ ...m, [key]: { ...m[key], ...patch } }))

  const markRemainingOk = () =>
    setMarks((m) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v.status ? v : { ...v, status: "ok" }])))

  const submit = () => {
    const missing = items.find((i) => !marks[keyOf(i)].status)
    if (missing) {
      toast.error(`Mark every item first. ${missing.label} is still open.`)
      return
    }
    start(async () => {
      const res = await completeCheck({
        runId,
        items: items.map((i) => {
          const m = marks[keyOf(i)]
          return { productId: i.productId, areaId: i.areaId, status: m.status, notes: m.notes.trim() || null }
        }),
      })
      if (!res.ok) {
        toast.error(res.error ?? "Could not save the checklist.")
        return
      }
      toast.success(flagged ? `Checklist complete. ${flagged} item(s) flagged.` : "Checklist complete.")
      router.push("/admin/inventory/checklists")
    })
  }

  return (
    <div className="flex flex-col gap-6 pb-24">
      {groups.map((g) => (
        <section key={g.name} aria-label={g.name} className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">{g.name}</h2>
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
            {g.items.map((item) => {
              const key = keyOf(item)
              const mark = marks[key]
              const needsNote = mark.status && mark.status !== "ok"
              return (
                <li key={key} className="flex flex-col gap-3 p-3 md:flex-row md:items-center md:justify-between">
                  <div className="min-w-0">
                    <p className="font-medium text-foreground">{item.label}</p>
                    {item.detail ? <p className="text-sm text-muted-foreground">{item.detail}</p> : null}
                  </div>
                  <div className="flex flex-col gap-2 md:items-end">
                    <div role="radiogroup" aria-label={`Status for ${item.label}`} className="flex gap-1">
                      {CHECK_STATUSES.map((s) => (
                        <button
                          key={s}
                          type="button"
                          role="radio"
                          aria-checked={mark.status === s}
                          data-on={mark.status === s}
                          disabled={readOnly}
                          onClick={() => update(key, { status: s })}
                          className={cn(
                            "h-10 min-w-14 rounded-md border border-border px-3 text-sm font-medium text-foreground transition-colors hover:bg-muted disabled:cursor-default disabled:hover:bg-transparent",
                            STATUS_STYLES[s],
                          )}
                        >
                          {CHECK_STATUS_LABELS[s]}
                        </button>
                      ))}
                    </div>
                    {needsNote || (readOnly && mark.notes) ? (
                      <Input
                        aria-label={`Note for ${item.label}`}
                        placeholder={mark.status === "issue" ? "What's wrong? (required)" : "Note (optional)"}
                        value={mark.notes}
                        maxLength={500}
                        readOnly={readOnly}
                        onChange={(e) => update(key, { notes: e.target.value })}
                        className="md:w-72"
                      />
                    ) : null}
                  </div>
                </li>
              )
            })}
          </ul>
        </section>
      ))}

      {readOnly ? null : (
        <div className="fixed inset-x-0 bottom-0 z-10 border-t border-border bg-background/95 backdrop-blur">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
            <p className="text-sm text-muted-foreground" aria-live="polite">
              <span className="font-medium text-foreground">
                {marked} of {items.length}
              </span>{" "}
              marked{flagged ? ` · ${flagged} flagged` : ""}
            </p>
            <div className="flex gap-2">
              <Button variant="outline" onClick={markRemainingOk} disabled={pending || marked === items.length}>
                Mark rest OK
              </Button>
              <Button onClick={submit} disabled={pending}>
                {pending ? "Saving…" : "Complete checklist"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
