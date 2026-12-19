"use client"

import { useState, useTransition } from "react"
import { ChevronDown, Plus } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { saveCategory, saveSubcategory } from "@/app/admin/inventory/setup-actions"
import {
  FREQUENCIES,
  FREQUENCY_LABELS,
  ITEM_KINDS,
  type Frequency,
  type ItemKind,
} from "@/lib/inventory/item-setup"
import { cn } from "@/lib/utils"

export interface SetupSubcategory {
  id: number
  category_id: number
  name: string
  code: string
  frequency_override: Frequency | null
  sort_order: number
  is_active: boolean
  item_count: number
}

export interface SetupCategory {
  id: number
  name: string
  default_kind: ItemKind
  default_frequency: Frequency
  sort_order: number
  is_active: boolean
  item_count: number
  subcategories: SetupSubcategory[]
}

const INHERIT = "inherit"

export function SetupCategories({ categories }: { categories: SetupCategory[] }) {
  const [open, setOpen] = useState<number | null>(categories[0]?.id ?? null)
  const [adding, setAdding] = useState(false)

  return (
    <div className="flex flex-col gap-3">
      {categories.map((c) => (
        <CategoryCard
          key={c.id}
          category={c}
          open={open === c.id}
          onToggle={() => setOpen(open === c.id ? null : c.id)}
        />
      ))}
      {adding ? (
        <div className="rounded-lg border border-dashed border-border bg-card p-4">
          <CategoryFields
            initial={{
              id: null,
              name: "",
              default_kind: "consumable",
              default_frequency: "weekly",
              sort_order: categories.length + 1,
              is_active: true,
            }}
            onDone={() => setAdding(false)}
            submitLabel="Add category"
          />
        </div>
      ) : (
        <Button variant="outline" className="self-start bg-transparent" onClick={() => setAdding(true)}>
          <Plus className="size-4" aria-hidden="true" />
          Add category
        </Button>
      )}
    </div>
  )
}

function CategoryCard({ category, open, onToggle }: { category: SetupCategory; open: boolean; onToggle: () => void }) {
  const panelId = `category-${category.id}`
  return (
    <div className={cn("rounded-lg border border-border bg-card", !category.is_active && "opacity-70")}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={panelId}
        className="flex w-full items-center justify-between gap-3 p-4 text-left"
      >
        <span className="flex flex-col">
          <span className="font-medium text-foreground">
            {category.name}
            {!category.is_active ? <span className="ml-2 text-xs text-muted-foreground">(inactive)</span> : null}
          </span>
          <span className="text-sm text-muted-foreground">
            {category.default_kind === "reusable" ? "Reusable" : "Consumable"} ·{" "}
            {FREQUENCY_LABELS[category.default_frequency]} counts · {category.item_count} items ·{" "}
            {category.subcategories.length} subcategories
          </span>
        </span>
        <ChevronDown
          className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")}
          aria-hidden="true"
        />
      </button>
      {open ? (
        <div id={panelId} className="flex flex-col gap-5 border-t border-border p-4">
          <CategoryFields initial={category} submitLabel="Save category" />
          <SubcategoryList category={category} />
        </div>
      ) : null}
    </div>
  )
}

type CategoryDraft = Pick<SetupCategory, "name" | "default_kind" | "default_frequency" | "sort_order" | "is_active"> & {
  id: number | null
}

function CategoryFields({
  initial,
  submitLabel,
  onDone,
}: {
  initial: CategoryDraft
  submitLabel: string
  onDone?: () => void
}) {
  const [draft, setDraft] = useState<CategoryDraft>(initial)
  const [pending, start] = useTransition()
  const prefix = `cat-${initial.id ?? "new"}`

  function submit(e: React.FormEvent) {
    e.preventDefault()
    start(async () => {
      const result = await saveCategory({
        id: draft.id,
        name: draft.name,
        defaultKind: draft.default_kind,
        defaultFrequency: draft.default_frequency,
        sortOrder: draft.sort_order,
        isActive: draft.is_active,
      })
      if (!result.ok) return void toast.error(result.error ?? "Couldn't save.")
      toast.success(draft.id ? "Category saved." : "Category added.")
      onDone?.()
    })
  }

  return (
    <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-[2fr_1.5fr_1fr_auto_auto] lg:items-end">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${prefix}-name`}>Name</Label>
        <Input
          id={`${prefix}-name`}
          value={draft.name}
          maxLength={80}
          required
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${prefix}-kind`}>New items default to</Label>
        <Select
          value={draft.default_kind}
          onValueChange={(v) => setDraft({ ...draft, default_kind: v as ItemKind })}
        >
          <SelectTrigger id={`${prefix}-kind`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ITEM_KINDS.map((k) => (
              <SelectItem key={k} value={k}>
                {k === "consumable" ? "Consumable" : "Reusable"}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${prefix}-freq`}>Count</Label>
        <Select
          value={draft.default_frequency}
          onValueChange={(v) => setDraft({ ...draft, default_frequency: v as Frequency })}
        >
          <SelectTrigger id={`${prefix}-freq`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {FREQUENCIES.map((f) => (
              <SelectItem key={f} value={f}>
                {FREQUENCY_LABELS[f]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex items-center gap-2 lg:h-9">
        <Switch
          id={`${prefix}-active`}
          checked={draft.is_active}
          onCheckedChange={(v) => setDraft({ ...draft, is_active: v })}
        />
        <Label htmlFor={`${prefix}-active`}>Active</Label>
      </div>
      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : submitLabel}
        </Button>
        {onDone ? (
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        ) : null}
      </div>
    </form>
  )
}

function SubcategoryList({ category }: { category: SetupCategory }) {
  const [adding, setAdding] = useState(false)
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-sm font-medium text-foreground">Subcategories</h3>
      {category.subcategories.length === 0 ? (
        <p className="text-sm text-muted-foreground">None yet.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
          {category.subcategories.map((s) => (
            <li key={s.id} className="p-3">
              <SubcategoryRow categoryId={category.id} initial={s} />
            </li>
          ))}
        </ul>
      )}
      {adding ? (
        <div className="rounded-md border border-dashed border-border p-3">
          <SubcategoryRow
            categoryId={category.id}
            initial={{
              id: 0,
              category_id: category.id,
              name: "",
              code: "",
              frequency_override: null,
              sort_order: category.subcategories.length + 1,
              is_active: true,
              item_count: 0,
            }}
            onDone={() => setAdding(false)}
          />
        </div>
      ) : (
        <Button variant="ghost" size="sm" className="self-start" onClick={() => setAdding(true)}>
          <Plus className="size-4" aria-hidden="true" />
          Add subcategory
        </Button>
      )}
    </div>
  )
}

function SubcategoryRow({
  categoryId,
  initial,
  onDone,
}: {
  categoryId: number
  initial: SetupSubcategory
  onDone?: () => void
}) {
  const [draft, setDraft] = useState(initial)
  const [pending, start] = useTransition()
  const isNew = initial.id === 0
  const prefix = `sub-${isNew ? `new-${categoryId}` : initial.id}`

  function submit(e: React.FormEvent) {
    e.preventDefault()
    start(async () => {
      const result = await saveSubcategory({
        id: isNew ? null : draft.id,
        categoryId,
        name: draft.name,
        code: draft.code,
        frequencyOverride: draft.frequency_override,
        sortOrder: draft.sort_order,
        isActive: draft.is_active,
      })
      if (!result.ok) return void toast.error(result.error ?? "Couldn't save.")
      toast.success(isNew ? "Subcategory added." : "Subcategory saved.")
      onDone?.()
    })
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
      <div className="flex min-w-40 flex-1 flex-col gap-1.5">
        <Label htmlFor={`${prefix}-name`} className="text-xs">
          Name{!isNew ? <span className="ml-1 text-muted-foreground">({initial.item_count} items)</span> : null}
        </Label>
        <Input
          id={`${prefix}-name`}
          value={draft.name}
          maxLength={80}
          required
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
        />
      </div>
      <div className="flex w-full flex-col gap-1.5 sm:w-24">
        <Label htmlFor={`${prefix}-code`} className="text-xs">
          Item ID code
        </Label>
        <Input
          id={`${prefix}-code`}
          value={draft.code}
          maxLength={3}
          required={!isNew}
          placeholder={isNew ? "Auto" : undefined}
          pattern="[A-Za-z][A-Za-z0-9]{1,2}"
          title="2–3 characters: a letter, then letters or numbers"
          autoCapitalize="characters"
          className="font-mono uppercase"
          aria-describedby={`${prefix}-code-hint`}
          onChange={(e) => setDraft({ ...draft, code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })}
        />
        <span id={`${prefix}-code-hint`} className="sr-only">
          Used in new Item IDs. Existing Item IDs keep their current code.
        </span>
      </div>
      <div className="flex w-full flex-col gap-1.5 sm:w-44">
        <Label htmlFor={`${prefix}-freq`} className="text-xs">
          Count
        </Label>
        <Select
          value={draft.frequency_override ?? INHERIT}
          onValueChange={(v) => setDraft({ ...draft, frequency_override: v === INHERIT ? null : (v as Frequency) })}
        >
          <SelectTrigger id={`${prefix}-freq`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={INHERIT}>Same as category</SelectItem>
            {FREQUENCIES.map((f) => (
              <SelectItem key={f} value={f}>
                {FREQUENCY_LABELS[f]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex h-9 items-center gap-2">
        <Switch
          id={`${prefix}-active`}
          checked={draft.is_active}
          onCheckedChange={(v) => setDraft({ ...draft, is_active: v })}
        />
        <Label htmlFor={`${prefix}-active`} className="text-xs">
          Active
        </Label>
      </div>
      <div className="flex gap-2">
        <Button type="submit" size="sm" variant={isNew ? "default" : "outline"} disabled={pending}>
          {pending ? "Saving…" : isNew ? "Add" : "Save"}
        </Button>
        {onDone ? (
          <Button type="button" size="sm" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        ) : null}
      </div>
    </form>
  )
}
