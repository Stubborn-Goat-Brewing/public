"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getAdminSession } from "@/lib/admin/guard";
import { SERVICE_FREQUENCIES } from "@/lib/inventory/services";

type Result = { ok: boolean; error?: string; id?: string };

const UNAUTHORIZED: Result = {
  ok: false,
  error: "You do not have permission to do that, or your session expired.",
};

const uuid = z.string().uuid();
const isoDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date.")
  .refine(
    (v) =>
      !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) &&
      new Date(`${v}T00:00:00Z`).toISOString().startsWith(v),
    "Enter a valid date.",
  );
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => (v ? v : null));

function invalid(parsed: { error: z.ZodError }): Result {
  return {
    ok: false,
    error: parsed.error.issues[0]?.message ?? "Invalid input.",
  };
}

function revalidate() {
  revalidatePath("/admin/inventory", "layout");
}

const serviceSchema = z
  .object({
    id: uuid.optional(),
    vendor_id: uuid,
    location_id: z.number().int().positive("Choose a location."),
    name: z.string().trim().min(1, "Enter what the service is.").max(120),
    frequency: z.enum(SERVICE_FREQUENCIES),
    starts_on: isoDay.nullable(),
    ends_on: isoDay.nullable(),
    cost: z
      .number()
      .min(0, "Cost can't be negative.")
      .max(99_999_999)
      .nullable(),
    notes: optionalText(2000),
    is_active: z.boolean(),
  })
  .strict()
  .transform((v) => ({
    ...v,
    starts_on: v.frequency === "as_needed" ? null : v.starts_on,
  }))
  .refine((v) => v.frequency === "as_needed" || v.starts_on !== null, {
    message: "Enter the first scheduled visit date.",
  })
  .refine((v) => !v.ends_on || !v.starts_on || v.ends_on >= v.starts_on, {
    message: "The contract end date must be after the first visit.",
  });

export async function saveVendorService(input: unknown): Promise<Result> {
  const session = await getAdminSession("inventory.manage");
  if (!session) return UNAUTHORIZED;
  const parsed = serviceSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed);
  const { id, ...fields } = parsed.data;
  const { supabase } = session;

  if (id) {
    const { vendor_id, ...updates } = fields;
    const { data, error } = await supabase
      .from("vendor_services")
      .update(updates)
      .eq("id", id)
      .eq("vendor_id", vendor_id)
      .select("id")
      .maybeSingle();
    if (error) return { ok: false, error: error.message };
    if (!data) return { ok: false, error: "That service no longer exists." };
    revalidate();
    return { ok: true, id };
  }

  const { data, error } = await supabase
    .from("vendor_services")
    .insert(fields)
    .select("id")
    .single();
  if (error) return { ok: false, error: error.message };
  revalidate();
  return { ok: true, id: data.id as string };
}

export async function deleteVendorService(id: unknown): Promise<Result> {
  const session = await getAdminSession("inventory.manage");
  if (!session) return UNAUTHORIZED;
  const parsed = uuid.safeParse(id);
  if (!parsed.success) return invalid(parsed);
  const { error } = await session.supabase
    .from("vendor_services")
    .delete()
    .eq("id", parsed.data);
  if (error) return { ok: false, error: error.message };
  revalidate();
  return { ok: true };
}

const visitSchema = z.discriminatedUnion("status", [
  z
    .object({
      status: z.literal("done"),
      service_id: uuid,
      due_on: isoDay.nullable(),
      done_on: isoDay,
      notes: optionalText(500),
    })
    .strict(),
  z
    .object({
      status: z.literal("skipped"),
      service_id: uuid,
      due_on: isoDay,
      notes: z.string().trim().min(3, "Enter a reason for skipping.").max(500),
    })
    .strict(),
]);

export async function logServiceVisit(input: unknown): Promise<Result> {
  const session = await getAdminSession("inventory.manage");
  if (!session) return UNAUTHORIZED;
  const parsed = visitSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed);
  const v = parsed.data;
  const row: Record<string, unknown> = {
    service_id: v.service_id,
    status: v.status,
    due_on: v.due_on,
    done_on: v.status === "done" ? v.done_on : null,
    notes: v.notes,
  };
  const { data, error } = await session.supabase
    .from("vendor_service_visits")
    .insert(row)
    .select("id")
    .single();
  if (error) {
    if (error.code === "23505")
      return { ok: false, error: "That visit has already been recorded." };
    return { ok: false, error: error.message };
  }
  revalidate();
  return { ok: true, id: data.id as string };
}

export async function removeServiceVisit(id: unknown): Promise<Result> {
  const session = await getAdminSession("inventory.manage");
  if (!session) return UNAUTHORIZED;
  const parsed = uuid.safeParse(id);
  if (!parsed.success) return invalid(parsed);
  const { error } = await session.supabase
    .from("vendor_service_visits")
    .delete()
    .eq("id", parsed.data);
  if (error) return { ok: false, error: error.message };
  revalidate();
  return { ok: true };
}
