"use client"

import { useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { AlertTriangle, Ban, Check, Link2, Loader2, RefreshCw, RotateCcw, Unlink } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import {
  confirmNotDuplicate,
  disputeInvoice,
  endInvoiceDispute,
  linkInvoiceOrder,
  recordInvoicePayment,
  refreshInvoiceFlags,
  reopenInvoiceFlag,
  resolveInvoiceFlag,
  setInvoiceScheduled,
  unlinkInvoiceOrder,
  updateInvoiceExtras,
  voidInvoice,
} from "@/app/admin/inventory/invoice-v2-actions"
import {
  FLAG_KIND_LABEL,
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABEL,
  PAYMENT_STATUS_LABEL,
  formatMoney,
  type InvoiceStatus,
  type PaymentMethod,
  type PaymentStatus,
} from "@/lib/inventory/invoices"
import { formatCountDate } from "@/lib/inventory/format"
import { cn } from "@/lib/utils"

export interface ControlsInvoice {
  id: string
  status: InvoiceStatus
  total: number | null
  due_date: string | null
  freight: number | null
  credits: number | null
  match_tolerance_pct: number | null
  match_tolerance_abs: number | null
  payment_status: PaymentStatus
  amount_paid: number
  dispute_reason: string | null
  voided_at: string | null
  void_reason: string | null
}

export interface OrderRef {
  id: string
  order_number: number
  status: string
}

export interface InvoiceFlag {
  id: string
  kind: string
  detail: string
  status: "open" | "resolved" | "confirmed"
  resolution_note: string | null
  resolved_by: string | null
  resolved_at: string | null
}

export interface InvoicePayment {
  id: string
  amount: number
  paid_on: string
  method: PaymentMethod
  reference: string | null
  notes: string | null
  by: string | null
}

export interface MatchRow {
  po_line_id: string
  order_number: number
  product_label: string
  ordered_base: number
  received_base: number
  damaged_base: number
  invoiced_base_this: number
  invoiced_base: number
}

type Result = { ok: boolean; error?: string }

function parseMoney(value: string): number | null | "invalid" {
  const trimmed = value.trim().replace(/[$,]/g, "")
  if (!trimmed) return null
  const n = Number(trimmed)
  return Number.isFinite(n) ? n : "invalid"
}

function qty(n: number) {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, "").replace(/\.$/, "")
}

export function InvoiceControls({
  invoice,
  linkedOrders,
  candidateOrders,
  flags,
  payments,
  matchRows,
  canPay,
}: {
  invoice: ControlsInvoice
  linkedOrders: OrderRef[]
  candidateOrders: OrderRef[]
  flags: InvoiceFlag[]
  payments: InvoicePayment[]
  matchRows: MatchRow[]
  canPay: boolean
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const voided = invoice.voided_at !== null
  const locked = voided || invoice.status === "approved"

  function run(action: () => Promise<Result>, success: string, after?: () => void) {
    startTransition(async () => {
      const result = await action()
      if (!result?.ok) {
        toast.error(result?.error ?? "Something went wrong.")
        return
      }
      toast.success(success)
      after?.()
      router.refresh()
    })
  }

  const openFlags = flags.filter((f) => f.status === "open")
  const closedFlags = flags.filter((f) => f.status !== "open")

  return (
    <div className="flex flex-col gap-6">
      {voided ? (
        <Banner tone="error">
          Voided{invoice.void_reason ? `: ${invoice.void_reason}` : "."} It no longer counts toward cost history or duplicate
          checks.
        </Banner>
      ) : null}
      {invoice.status === "disputed" ? (
        <Banner tone="error">
          <span className="flex flex-wrap items-center justify-between gap-2">
            <span>Disputed with the supplier: {invoice.dispute_reason}</span>
            <Button
              size="sm"
              variant="outline"
              disabled={pending}
              onClick={() => run(() => endInvoiceDispute(invoice.id), "Back in review.")}
            >
              End dispute
            </Button>
          </span>
        </Banner>
      ) : null}

      <section aria-labelledby="inv-flags" className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 id="inv-flags" className="text-base font-semibold text-foreground">
            Checks{" "}
            <span className="text-sm font-normal text-muted-foreground">
              {openFlags.length ? `${openFlags.length} open` : "all clear"}
            </span>
          </h2>
          {!locked ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={pending}
              onClick={() => run(() => refreshInvoiceFlags(invoice.id), "Checks re-run.")}
            >
              <RefreshCw className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Re-check
            </Button>
          ) : null}
        </div>
        {openFlags.length === 0 && closedFlags.length === 0 ? (
          <p className="text-sm leading-relaxed text-muted-foreground">
            No issues found against the linked orders and receipts.
          </p>
        ) : null}
        <ul className="flex flex-col gap-2">
          {openFlags.map((f) => (
            <li
              key={f.id}
              className="flex flex-col gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 sm:flex-row sm:items-start sm:justify-between"
            >
              <div className="flex min-w-0 gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground">{FLAG_KIND_LABEL[f.kind] ?? f.kind}</p>
                  <p className="text-sm leading-relaxed text-muted-foreground">{f.detail}</p>
                </div>
              </div>
              {!locked ? (
                <NoteDialog
                  trigger={f.kind === "possible_duplicate" ? "Not a duplicate" : "Resolve"}
                  title={f.kind === "possible_duplicate" ? "Confirm this isn't a duplicate" : "Resolve this check"}
                  description={f.detail}
                  label={f.kind === "possible_duplicate" ? "Why it's different" : "Resolution note"}
                  confirm={f.kind === "possible_duplicate" ? "Confirm" : "Resolve"}
                  pending={pending}
                  onSubmit={(note, done) =>
                    run(
                      () =>
                        f.kind === "possible_duplicate"
                          ? confirmNotDuplicate({ flagId: f.id, note })
                          : resolveInvoiceFlag({ flagId: f.id, note }),
                      "Resolved.",
                      done,
                    )
                  }
                />
              ) : null}
            </li>
          ))}
          {closedFlags.map((f) => (
            <li key={f.id} className="flex flex-col gap-2 rounded-md border border-border p-3 sm:flex-row sm:justify-between">
              <div className="flex min-w-0 gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground">{FLAG_KIND_LABEL[f.kind] ?? f.kind}</p>
                  <p className="text-sm leading-relaxed text-muted-foreground">{f.detail}</p>
                  <p className="mt-1 text-sm leading-relaxed text-foreground">
                    {f.resolution_note}
                    <span className="text-muted-foreground">
                      {" "}
                      {[f.resolved_by, f.resolved_at ? formatCountDate(f.resolved_at.slice(0, 10)) : null]
                        .filter(Boolean)
                        .join(", ")}
                    </span>
                  </p>
                </div>
              </div>
              {!locked ? (
                <Button
                  size="sm"
                  variant="ghost"
                  className="self-start"
                  disabled={pending}
                  onClick={() => run(() => reopenInvoiceFlag(f.id), "Reopened.")}
                >
                  <RotateCcw className="mr-1.5 h-4 w-4" aria-hidden="true" />
                  Reopen
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
        {!locked && invoice.status === "needs_review" ? (
          <div className="flex justify-end">
            <NoteDialog
              trigger="Dispute with supplier"
              triggerVariant="outline"
              title="Dispute this invoice"
              description="Approval is blocked until the dispute ends. Note what you're asking the supplier to fix."
              label="Dispute reason"
              confirm="Mark disputed"
              pending={pending}
              onSubmit={(reason, done) =>
                run(() => disputeInvoice({ invoiceId: invoice.id, reason }), "Marked disputed.", done)
              }
            />
          </div>
        ) : null}
      </section>

      <OrdersSection
        invoiceId={invoice.id}
        linkedOrders={linkedOrders}
        candidateOrders={candidateOrders}
        matchRows={matchRows}
        locked={locked}
        pending={pending}
        run={run}
      />

      <ExtrasSection key={`${invoice.due_date}-${invoice.freight}-${invoice.credits}`} invoice={invoice} locked={locked} pending={pending} run={run} />

      <PaymentsSection invoice={invoice} payments={payments} canPay={canPay} pending={pending} run={run} />
    </div>
  )
}

type Run = (action: () => Promise<Result>, success: string, after?: () => void) => void

function OrdersSection({
  invoiceId,
  linkedOrders,
  candidateOrders,
  matchRows,
  locked,
  pending,
  run,
}: {
  invoiceId: string
  linkedOrders: OrderRef[]
  candidateOrders: OrderRef[]
  matchRows: MatchRow[]
  locked: boolean
  pending: boolean
  run: Run
}) {
  const [orderId, setOrderId] = useState("")
  const available = candidateOrders.filter((o) => !linkedOrders.some((l) => l.id === o.id))

  return (
    <section aria-labelledby="inv-orders" className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
      <h2 id="inv-orders" className="text-base font-semibold text-foreground">
        Orders and receiving
      </h2>
      {linkedOrders.length ? (
        <ul className="flex flex-wrap gap-2">
          {linkedOrders.map((o) => (
            <li key={o.id} className="flex items-center gap-1 rounded-md border border-border py-1 pl-3 pr-1 text-sm">
              <Link href={`/admin/inventory/orders/${o.id}`} className="text-foreground underline-offset-4 hover:underline">
                Order #{o.order_number}
              </Link>
              {!locked ? (
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-7 w-7"
                  disabled={pending}
                  aria-label={`Unlink order #${o.order_number}`}
                  onClick={() => run(() => unlinkInvoiceOrder({ invoiceId, orderId: o.id }), "Order unlinked.")}
                >
                  <Unlink className="h-4 w-4" aria-hidden="true" />
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm leading-relaxed text-muted-foreground">Not linked to any order yet.</p>
      )}
      {!locked && available.length ? (
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex min-w-48 flex-1 flex-col gap-1.5">
            <Label htmlFor="inv-link-order">Link an order from this supplier</Label>
            <Select value={orderId} onValueChange={setOrderId}>
              <SelectTrigger id="inv-link-order">
                <SelectValue placeholder="Choose an order" />
              </SelectTrigger>
              <SelectContent>
                {available.map((o) => (
                  <SelectItem key={o.id} value={o.id}>
                    #{o.order_number} ({o.status.replace(/_/g, " ")})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button
            variant="outline"
            disabled={!orderId || pending}
            onClick={() => run(() => linkInvoiceOrder({ invoiceId, orderId }), "Order linked.", () => setOrderId(""))}
          >
            <Link2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
            Link
          </Button>
        </div>
      ) : null}
      {matchRows.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">Ordered, received, and invoiced quantities in base units</caption>
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                <th scope="col" className="py-2 pr-3 font-medium">
                  Item
                </th>
                <th scope="col" className="px-2 py-2 text-right font-medium">
                  Ordered
                </th>
                <th scope="col" className="px-2 py-2 text-right font-medium">
                  Received
                </th>
                <th scope="col" className="px-2 py-2 text-right font-medium">
                  This invoice
                </th>
                <th scope="col" className="py-2 pl-2 text-right font-medium">
                  All invoices
                </th>
              </tr>
            </thead>
            <tbody>
              {matchRows.map((r) => {
                const over = r.invoiced_base > r.received_base + 0.0001
                return (
                  <tr key={r.po_line_id} className="border-b border-border last:border-0">
                    <td className="py-2 pr-3 text-foreground">
                      {r.product_label}
                      {linkedOrders.length > 1 ? (
                        <span className="text-muted-foreground"> #{r.order_number}</span>
                      ) : null}
                    </td>
                    <td className="px-2 py-2 text-right tabular-nums text-muted-foreground">{qty(r.ordered_base)}</td>
                    <td className="px-2 py-2 text-right tabular-nums text-foreground">
                      {qty(r.received_base)}
                      {r.damaged_base > 0 ? (
                        <span className="text-destructive"> ({qty(r.damaged_base)} dmg)</span>
                      ) : null}
                    </td>
                    <td className="px-2 py-2 text-right tabular-nums text-foreground">{qty(r.invoiced_base_this)}</td>
                    <td className={cn("py-2 pl-2 text-right tabular-nums", over ? "font-medium text-destructive" : "text-foreground")}>
                      {qty(r.invoiced_base)}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  )
}

function ExtrasSection({
  invoice,
  locked,
  pending,
  run,
}: {
  invoice: ControlsInvoice
  locked: boolean
  pending: boolean
  run: Run
}) {
  const [due, setDue] = useState(invoice.due_date ?? "")
  const [freight, setFreight] = useState(invoice.freight?.toFixed(2) ?? "")
  const [credits, setCredits] = useState(invoice.credits?.toFixed(2) ?? "")
  const [pct, setPct] = useState(invoice.match_tolerance_pct?.toString() ?? "")
  const [abs, setAbs] = useState(invoice.match_tolerance_abs?.toFixed(2) ?? "")

  function save() {
    const values = [freight, credits, pct, abs].map(parseMoney)
    if (values.includes("invalid")) return void toast.error("Some amounts aren't valid numbers.")
    const [f, c, p, a] = values as (number | null)[]
    run(
      () =>
        updateInvoiceExtras({
          invoiceId: invoice.id,
          dueDate: due || null,
          freight: f,
          credits: c,
          tolerancePct: p,
          toleranceAbs: a,
        }),
      "Saved. Checks re-run.",
    )
  }

  return (
    <section aria-labelledby="inv-extras" className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
      <h2 id="inv-extras" className="text-base font-semibold text-foreground">
        Terms and charges
      </h2>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field id="inv-due" label="Due date">
          <Input id="inv-due" type="date" value={due} disabled={locked} onChange={(e) => setDue(e.target.value)} />
        </Field>
        <Field id="inv-freight" label="Freight">
          <Input id="inv-freight" inputMode="decimal" value={freight} disabled={locked} onChange={(e) => setFreight(e.target.value)} placeholder="0.00" />
        </Field>
        <Field id="inv-credits" label="Credits">
          <Input id="inv-credits" inputMode="decimal" value={credits} disabled={locked} onChange={(e) => setCredits(e.target.value)} placeholder="0.00" />
        </Field>
        <Field id="inv-tol-pct" label="Price tolerance %">
          <Input id="inv-tol-pct" inputMode="decimal" value={pct} disabled={locked} onChange={(e) => setPct(e.target.value)} placeholder="Default" />
        </Field>
        <Field id="inv-tol-abs" label="Price tolerance $">
          <Input id="inv-tol-abs" inputMode="decimal" value={abs} disabled={locked} onChange={(e) => setAbs(e.target.value)} placeholder="Default" />
        </Field>
      </div>
      {!locked ? (
        <div className="flex justify-end">
          <Button variant="outline" disabled={pending} onClick={save}>
            {pending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            Save terms
          </Button>
        </div>
      ) : null}
    </section>
  )
}

function PaymentsSection({
  invoice,
  payments,
  canPay,
  pending,
  run,
}: {
  invoice: ControlsInvoice
  payments: InvoicePayment[]
  canPay: boolean
  pending: boolean
  run: Run
}) {
  const voided = invoice.voided_at !== null
  const balance = invoice.total !== null ? invoice.total - invoice.amount_paid : null

  return (
    <section aria-labelledby="inv-payments" className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="inv-payments" className="text-base font-semibold text-foreground">
          Payment{" "}
          <span className="text-sm font-normal text-muted-foreground">
            {PAYMENT_STATUS_LABEL[invoice.payment_status]}
          </span>
        </h2>
        <p className="text-sm tabular-nums text-muted-foreground">
          Paid {formatMoney(invoice.amount_paid)}
          {balance !== null && !voided ? ` · Balance ${formatMoney(balance)}` : ""}
        </p>
      </div>
      {payments.length ? (
        <ul className="flex flex-col divide-y divide-border">
          {payments.map((p) => (
            <li key={p.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2 text-sm">
              <span className="text-foreground">
                {formatCountDate(p.paid_on)} · {PAYMENT_METHOD_LABEL[p.method]}
                {p.reference ? ` ${p.reference}` : ""}
                {p.notes ? <span className="text-muted-foreground"> · {p.notes}</span> : null}
                {p.by ? <span className="text-muted-foreground"> · {p.by}</span> : null}
              </span>
              <span className={cn("tabular-nums", p.amount < 0 ? "text-destructive" : "text-foreground")}>
                {formatMoney(p.amount)}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm leading-relaxed text-muted-foreground">No payments recorded.</p>
      )}
      {canPay && !voided ? (
        <div className="flex flex-wrap justify-end gap-2">
          {invoice.payment_status === "unpaid" || invoice.payment_status === "scheduled" ? (
            <Button
              variant="ghost"
              disabled={pending}
              onClick={() =>
                run(
                  () => setInvoiceScheduled({ invoiceId: invoice.id, scheduled: invoice.payment_status === "unpaid" }),
                  invoice.payment_status === "unpaid" ? "Marked scheduled." : "Unscheduled.",
                )
              }
            >
              {invoice.payment_status === "unpaid" ? "Mark scheduled" : "Unschedule"}
            </Button>
          ) : null}
          {invoice.amount_paid <= 0.005 ? (
            <NoteDialog
              trigger="Void"
              triggerVariant="ghost"
              icon={<Ban className="mr-1.5 h-4 w-4" aria-hidden="true" />}
              title="Void this invoice"
              description="Voiding removes its prices from cost history and excludes it from duplicate checks. This can't be undone."
              label="Reason"
              confirm="Void invoice"
              destructive
              pending={pending}
              onSubmit={(reason, done) => run(() => voidInvoice({ invoiceId: invoice.id, reason }), "Invoice voided.", done)}
            />
          ) : null}
          <PaymentDialog invoiceId={invoice.id} balance={balance} pending={pending} run={run} />
        </div>
      ) : null}
    </section>
  )
}

function PaymentDialog({
  invoiceId,
  balance,
  pending,
  run,
}: {
  invoiceId: string
  balance: number | null
  pending: boolean
  run: Run
}) {
  const [open, setOpen] = useState(false)
  const [amount, setAmount] = useState("")
  const [paidOn, setPaidOn] = useState("")
  const [method, setMethod] = useState<PaymentMethod>("check")
  const [reference, setReference] = useState("")
  const [notes, setNotes] = useState("")
  const [key, setKey] = useState("")

  function onOpenChange(next: boolean) {
    setOpen(next)
    if (next) {
      setAmount(balance !== null && balance > 0 ? balance.toFixed(2) : "")
      setPaidOn(new Date().toLocaleDateString("en-CA"))
      setReference("")
      setNotes("")
      setKey(crypto.randomUUID())
    }
  }

  function submit() {
    const value = parseMoney(amount)
    if (value === null || value === "invalid" || value === 0) return void toast.error("Enter a payment amount.")
    run(
      () =>
        recordInvoicePayment({
          invoiceId,
          amount: value,
          paidOn,
          method,
          reference: reference || null,
          notes: notes || null,
          idempotencyKey: key,
        }),
      value < 0 ? "Refund recorded." : "Payment recorded.",
      () => setOpen(false),
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button>Record payment</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Record a payment</DialogTitle>
          <DialogDescription>Enter a negative amount to record a refund from the supplier.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="pay-amount" label="Amount">
            <Input id="pay-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
          <Field id="pay-date" label="Paid on">
            <Input id="pay-date" type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
          </Field>
          <Field id="pay-method" label="Method">
            <Select value={method} onValueChange={(v) => setMethod(v as PaymentMethod)}>
              <SelectTrigger id="pay-method">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PAYMENT_METHODS.map((m) => (
                  <SelectItem key={m} value={m}>
                    {PAYMENT_METHOD_LABEL[m]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field id="pay-ref" label="Check or reference #">
            <Input id="pay-ref" maxLength={100} value={reference} onChange={(e) => setReference(e.target.value)} />
          </Field>
        </div>
        <Field id="pay-notes" label="Notes">
          <Textarea id="pay-notes" maxLength={500} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button disabled={pending || !paidOn} onClick={submit}>
            {pending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            Record
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function NoteDialog({
  trigger,
  triggerVariant = "outline",
  icon,
  title,
  description,
  label,
  confirm,
  destructive,
  pending,
  onSubmit,
}: {
  trigger: string
  triggerVariant?: "outline" | "ghost"
  icon?: React.ReactNode
  title: string
  description: string
  label: string
  confirm: string
  destructive?: boolean
  pending: boolean
  onSubmit: (note: string, done: () => void) => void
}) {
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState("")
  const tooShort = note.trim().length < 3

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) setNote("")
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant={triggerVariant} className="shrink-0 self-start">
          {icon}
          {trigger}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <Field id="note-dialog-text" label={label}>
          <Textarea id="note-dialog-text" rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            variant={destructive ? "destructive" : "default"}
            disabled={pending || tooShort}
            onClick={() => onSubmit(note.trim(), () => setOpen(false))}
          >
            {confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  )
}

function Banner({ tone, children }: { tone: "error"; children: React.ReactNode }) {
  return (
    <div
      role="status"
      className={cn(
        "rounded-lg border p-3 text-sm leading-relaxed",
        tone === "error" && "border-destructive/40 bg-destructive/10 text-foreground",
      )}
    >
      {children}
    </div>
  )
}
