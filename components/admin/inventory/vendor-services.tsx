"use client";

import { useState, useTransition } from "react";
import { Check, Pencil, Plus, Trash2, Undo2 } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  deleteVendorService,
  logServiceVisit,
  removeServiceVisit,
  saveVendorService,
} from "@/app/admin/inventory/service-actions";
import {
  SERVICE_FREQUENCIES,
  SERVICE_FREQUENCY_LABELS,
  type ServiceFrequency,
  type VendorService,
} from "@/lib/inventory/services";

interface LocationOption {
  id: number;
  name: string;
}

export function ServiceDialog({
  vendorId,
  locations,
  service,
  defaultStart,
}: {
  vendorId: string;
  locations: LocationOption[];
  service?: VendorService;
  defaultStart: string;
}) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [form, setForm] = useState(() =>
    initialForm(service, locations, defaultStart),
  );
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((f) => ({ ...f, [key]: value }));
  const idPrefix = service ? `svc-${service.id}` : "svc-new";
  const scheduled = form.frequency !== "as_needed";

  function onOpenChange(next: boolean) {
    if (pending) return;
    if (next) setForm(initialForm(service, locations, defaultStart));
    setOpen(next);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const cost = form.cost.trim() === "" ? null : Number(form.cost);
    if (cost !== null && !Number.isFinite(cost)) {
      toast.error("Enter the cost as a number.");
      return;
    }
    start(async () => {
      const res = await saveVendorService({
        id: service?.id,
        vendor_id: vendorId,
        location_id: Number(form.location_id),
        name: form.name,
        frequency: form.frequency,
        starts_on: scheduled ? form.starts_on || null : null,
        ends_on: form.ends_on || null,
        cost,
        notes: form.notes,
        is_active: form.is_active,
      });
      if (!res.ok) {
        toast.error(res.error ?? "Could not save the service.");
        return;
      }
      toast.success(service ? "Service updated." : "Service added.");
      setOpen(false);
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        {service ? (
          <Button variant="ghost" size="sm" aria-label={`Edit ${service.name}`}>
            <Pencil className="size-4" aria-hidden />
            Edit
          </Button>
        ) : (
          <Button size="sm">
            <Plus className="size-4" aria-hidden />
            Add service
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <form className="flex flex-col gap-4" onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>
              {service ? "Edit service" : "Add a service"}
            </DialogTitle>
            <DialogDescription>
              What this vendor does for us, where, and how often. Scheduled
              visits repeat from the first visit date.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${idPrefix}-name`}>Service</Label>
            <Input
              id={`${idPrefix}-name`}
              value={form.name}
              maxLength={120}
              placeholder="Grease trap cleaning"
              onChange={(e) => set("name", e.target.value)}
              required
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${idPrefix}-location`}>Location</Label>
              <Select
                value={form.location_id}
                onValueChange={(v) => set("location_id", v)}
              >
                <SelectTrigger id={`${idPrefix}-location`}>
                  <SelectValue placeholder="Choose a location" />
                </SelectTrigger>
                <SelectContent>
                  {locations.map((l) => (
                    <SelectItem key={l.id} value={String(l.id)}>
                      {l.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${idPrefix}-frequency`}>How often</Label>
              <Select
                value={form.frequency}
                onValueChange={(v) => set("frequency", v as ServiceFrequency)}
              >
                <SelectTrigger id={`${idPrefix}-frequency`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SERVICE_FREQUENCIES.map((f) => (
                    <SelectItem key={f} value={f}>
                      {SERVICE_FREQUENCY_LABELS[f]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {scheduled ? (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${idPrefix}-start`}>
                  First scheduled visit
                </Label>
                <Input
                  id={`${idPrefix}-start`}
                  type="date"
                  value={form.starts_on}
                  onChange={(e) => set("starts_on", e.target.value)}
                  required
                />
              </div>
            ) : null}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${idPrefix}-end`}>
                Contract ends{" "}
                <span className="font-normal text-muted-foreground">
                  (optional)
                </span>
              </Label>
              <Input
                id={`${idPrefix}-end`}
                type="date"
                value={form.ends_on}
                min={scheduled ? form.starts_on || undefined : undefined}
                onChange={(e) => set("ends_on", e.target.value)}
              />
            </div>
          </div>

          <div className="flex flex-col gap-1.5 sm:w-1/2 sm:pr-2">
            <Label htmlFor={`${idPrefix}-cost`}>
              Cost per visit{" "}
              <span className="font-normal text-muted-foreground">
                (optional)
              </span>
            </Label>
            <div className="relative">
              <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-muted-foreground">
                $
              </span>
              <Input
                id={`${idPrefix}-cost`}
                inputMode="decimal"
                className="pl-7"
                value={form.cost}
                placeholder="0.00"
                onChange={(e) =>
                  set("cost", e.target.value.replace(/[^\d.]/g, ""))
                }
              />
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${idPrefix}-notes`}>
              Notes{" "}
              <span className="font-normal text-muted-foreground">
                (optional)
              </span>
            </Label>
            <Textarea
              id={`${idPrefix}-notes`}
              value={form.notes}
              rows={3}
              maxLength={2000}
              placeholder="Access instructions, what's included, contract terms"
              onChange={(e) => set("notes", e.target.value)}
            />
          </div>

          {service ? (
            <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
              <Label
                htmlFor={`${idPrefix}-active`}
                className="flex flex-col items-start gap-0.5"
              >
                <span>Active</span>
                <span className="text-xs font-normal leading-relaxed text-muted-foreground">
                  Turn off when the contract ends. History is kept.
                </span>
              </Label>
              <Switch
                id={`${idPrefix}-active`}
                checked={form.is_active}
                onCheckedChange={(v) => set("is_active", v)}
              />
            </div>
          ) : null}

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={pending}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={pending || !form.location_id || !form.name.trim()}
            >
              {pending ? "Saving…" : service ? "Save service" : "Add service"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function initialForm(
  service: VendorService | undefined,
  locations: LocationOption[],
  defaultStart: string,
) {
  return {
    name: service?.name ?? "",
    location_id: service
      ? String(service.location_id)
      : locations.length === 1
        ? String(locations[0].id)
        : "",
    frequency: (service?.frequency ?? "monthly") as ServiceFrequency,
    starts_on: service?.starts_on ?? defaultStart,
    ends_on: service?.ends_on ?? "",
    cost: service?.cost != null ? service.cost.toFixed(2) : "",
    notes: service?.notes ?? "",
    is_active: service?.is_active ?? true,
  };
}

export function DeleteServiceButton({
  serviceId,
  name,
}: {
  serviceId: string;
  name: string;
}) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  return (
    <AlertDialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
      <AlertDialogTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="text-destructive hover:text-destructive"
          aria-label={`Delete ${name}`}
        >
          <Trash2 className="size-4" aria-hidden />
          Delete
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete {name}?</AlertDialogTitle>
          <AlertDialogDescription className="leading-relaxed">
            This removes the service and its visit history. To keep the history,
            edit the service and turn it off instead.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <Button
            variant="destructive"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const res = await deleteVendorService(serviceId);
                if (!res.ok) {
                  toast.error(res.error ?? "Could not delete.");
                  return;
                }
                setOpen(false);
                toast.success("Service deleted.");
              })
            }
          >
            {pending ? "Deleting…" : "Delete permanently"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Records a completed visit, either against a scheduled date or as an extra one. */
export function LogVisitButton({
  serviceId,
  dueOn,
  dueLabel,
  today,
  variant = "outline",
}: {
  serviceId: string;
  dueOn: string | null;
  dueLabel?: string;
  today: string;
  variant?: "outline" | "default";
}) {
  const [open, setOpen] = useState(false);
  const [doneOn, setDoneOn] = useState(dueOn && dueOn < today ? dueOn : today);
  const [notes, setNotes] = useState("");
  const [pending, start] = useTransition();
  const idPrefix = `visit-${serviceId}-${dueOn ?? "extra"}`;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return;
        if (next) {
          setDoneOn(dueOn && dueOn < today ? dueOn : today);
          setNotes("");
        }
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button variant={variant} size="sm">
          {dueOn ? (
            <Check className="size-4" aria-hidden />
          ) : (
            <Plus className="size-4" aria-hidden />
          )}
          {dueOn ? "Done" : "Log a visit"}
          {dueLabel ? <span className="sr-only"> for {dueLabel}</span> : null}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              const res = await logServiceVisit({
                status: "done",
                service_id: serviceId,
                due_on: dueOn,
                done_on: doneOn,
                notes,
              });
              if (!res.ok) {
                toast.error(res.error ?? "Could not record the visit.");
                return;
              }
              toast.success("Visit recorded.");
              setOpen(false);
            });
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {dueOn ? "Mark visit done" : "Log a visit"}
            </DialogTitle>
            <DialogDescription>
              {dueOn
                ? `Scheduled for ${dueLabel}.`
                : "Record a visit that wasn't on the schedule."}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${idPrefix}-date`}>Date of visit</Label>
            <Input
              id={`${idPrefix}-date`}
              type="date"
              value={doneOn}
              max={today}
              onChange={(e) => setDoneOn(e.target.value)}
              required
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${idPrefix}-notes`}>
              Notes{" "}
              <span className="font-normal text-muted-foreground">
                (optional)
              </span>
            </Label>
            <Textarea
              id={`${idPrefix}-notes`}
              value={notes}
              rows={3}
              maxLength={500}
              placeholder="Pumped 500 gallons, no issues"
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setOpen(false)}
              disabled={pending}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={pending || !doneOn}>
              {pending ? "Saving…" : "Save visit"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function SkipVisitButton({
  serviceId,
  dueOn,
  dueLabel,
}: {
  serviceId: string;
  dueOn: string;
  dueLabel: string;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, start] = useTransition();
  const fieldId = `skip-${serviceId}-${dueOn}`;
  const trimmed = reason.trim();

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm">
          Skipped
          <span className="sr-only"> for {dueLabel}</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              const res = await logServiceVisit({
                status: "skipped",
                service_id: serviceId,
                due_on: dueOn,
                notes: trimmed,
              });
              if (!res.ok) {
                toast.error(res.error ?? "Could not record the skip.");
                return;
              }
              toast.success("Marked as skipped.");
              setOpen(false);
              setReason("");
            });
          }}
        >
          <DialogHeader>
            <DialogTitle>Visit didn&apos;t happen</DialogTitle>
            <DialogDescription>
              Scheduled for {dueLabel}. The reason is kept in the visit history.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={fieldId}>Reason</Label>
            <Textarea
              id={fieldId}
              value={reason}
              rows={3}
              maxLength={500}
              placeholder="Vendor rescheduled to next month"
              onChange={(e) => setReason(e.target.value)}
              required
            />
          </div>
          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setOpen(false)}
              disabled={pending}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={pending || trimmed.length < 3}>
              {pending ? "Saving…" : "Mark skipped"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function RemoveVisitButton({
  visitId,
  label,
}: {
  visitId: string;
  label: string;
}) {
  const [pending, start] = useTransition();
  return (
    <Button
      variant="ghost"
      size="sm"
      className="h-7 px-2 text-muted-foreground"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const res = await removeServiceVisit(visitId);
          if (!res.ok) toast.error(res.error ?? "Could not undo.");
          else toast.success("Visit removed.");
        })
      }
    >
      <Undo2 className="size-3.5" aria-hidden />
      Undo
      <span className="sr-only"> {label}</span>
    </Button>
  );
}
