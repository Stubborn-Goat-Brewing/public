import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/admin/guard";
import { loadStaffNames } from "@/lib/admin/staff-names";
import { AdminShell } from "@/components/admin/admin-shell";
import { InventoryHeader } from "@/components/admin/inventory/inventory-subnav";
import { ProductStatusBadge } from "@/components/admin/inventory/status-badge";
import { ExternalLink, Mail, Phone } from "lucide-react";
import { EditVendorButton } from "@/components/admin/inventory/vendors-table";
import { VendorLoginCard } from "@/components/admin/inventory/vendor-login-card";
import {
  ACCOUNT_TYPE_LABELS,
  CONTACT_ROLE_LABELS,
  normalizeVendor,
  ORDERING_METHOD_LABELS,
  VENDOR_SELECT,
  vendorTypeLabel,
  type Vendor,
} from "@/lib/inventory/vendors";
import {
  SERVICE_FREQUENCY_LABELS,
  SERVICE_SELECT,
  serviceStatus,
  todayIn,
  VISIT_SELECT,
  type ServiceVisit,
  type VendorService,
} from "@/lib/inventory/services";
import {
  DeleteServiceButton,
  LogVisitButton,
  RemoveVisitButton,
  ServiceDialog,
  SkipVisitButton,
} from "@/components/admin/inventory/vendor-services";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { ProductStatus } from "@/lib/inventory/format";

export const metadata = {
  title: "Vendor | Admin",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

interface ProductSummary {
  id: string;
  sku: string;
  brand: string;
  name: string;
  container_size: string;
  category: string;
  status: ProductStatus;
  vendor_id: string;
}

interface HistoryRow {
  started_at: string;
  ended_at: string | null;
  products: ProductSummary;
}

const dateFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
});
const formatDate = (iso: string) => dateFormat.format(new Date(iso));
const dateTimeFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "America/New_York",
});
const formatDateTime = (iso: string) => dateTimeFormat.format(new Date(iso));

interface LoginEvent {
  id: number;
  action: "set" | "reveal" | "clear";
  actor: string | null;
  created_at: string;
}

const EVENT_LABELS: Record<LoginEvent["action"], string> = {
  set: "Saved",
  reveal: "Revealed",
  clear: "Removed",
};

function DetailItem({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={cn("flex flex-col gap-0.5", className)}>
      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </dt>
      <dd className="whitespace-pre-line text-sm leading-relaxed text-foreground">
        {children}
      </dd>
    </div>
  );
}

function PhoneLink({ phone }: { phone: string }) {
  return (
    <a
      href={`tel:${phone.replace(/[^\d+]/g, "")}`}
      className="inline-flex items-center gap-1.5 hover:text-foreground hover:underline"
    >
      <Phone className="h-3.5 w-3.5" aria-hidden="true" />
      {phone}
    </a>
  );
}

function EmailLink({ email }: { email: string }) {
  return (
    <a
      href={`mailto:${email}`}
      className="inline-flex items-center gap-1.5 break-all hover:text-foreground hover:underline"
    >
      <Mail className="h-3.5 w-3.5" aria-hidden="true" />
      {email}
    </a>
  );
}

function ExternalAnchor({ href }: { href: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 break-all underline-offset-4 hover:underline"
    >
      {href.replace(/^https?:\/\//, "")}
      <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}

export default async function VendorDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { email, supabase } = await requireAdmin("inventory.manage");

  const { data: vendor } = await supabase
    .from("vendors")
    .select(VENDOR_SELECT)
    .eq("id", id)
    .maybeSingle();
  if (!vendor) notFound();

  const [
    { data: current },
    { data: history },
    { data: vendors },
    { data: loginEvents },
    { data: serviceRows },
    { data: locationRows },
  ] = await Promise.all([
    supabase
      .from("products")
      .select(
        "id, sku, brand, name, container_size, category, status, vendor_id",
      )
      .eq("vendor_id", id)
      .order("brand")
      .order("name"),
    supabase
      .from("product_vendor_history")
      .select(
        "started_at, ended_at, products!inner(id, sku, brand, name, container_size, category, status, vendor_id)",
      )
      .eq("vendor_id", id)
      .order("started_at", { ascending: false }),
    supabase.from("vendors").select("id, name"),
    supabase
      .from("vendor_credential_events")
      .select("id, action, actor, created_at")
      .eq("vendor_id", id)
      .order("created_at", { ascending: false })
      .limit(5),
    supabase
      .from("vendor_services")
      .select(SERVICE_SELECT)
      .eq("vendor_id", id)
      .order("is_active", { ascending: false })
      .order("name"),
    supabase
      .from("locations")
      .select("id, name, timezone, is_active")
      .order("sort_order"),
  ]);

  const services = ((serviceRows ?? []) as VendorService[]).map((s) => ({
    ...s,
    cost: s.cost === null ? null : Number(s.cost),
  }));
  const { data: visitRows } = services.length
    ? await supabase
        .from("vendor_service_visits")
        .select(VISIT_SELECT)
        .in(
          "service_id",
          services.map((s) => s.id),
        )
        .order("created_at", { ascending: false })
        .limit(500)
    : { data: [] };
  const locations = (locationRows ?? []) as {
    id: number;
    name: string;
    timezone: string;
    is_active: boolean;
  }[];

  const vendorName = new Map(
    (vendors ?? []).map((v) => [v.id as string, v.name as string]),
  );
  const historyRows = (history ?? []) as unknown as HistoryRow[];
  const sourcedSince = new Map<string, string>();
  for (const h of historyRows)
    if (!h.ended_at) sourcedSince.set(h.products.id, h.started_at);

  // Products sourced here before but now bought elsewhere; latest stint per product.
  const past = new Map<string, HistoryRow>();
  for (const h of historyRows) {
    if (!h.ended_at || h.products.vendor_id === id || past.has(h.products.id))
      continue;
    past.set(h.products.id, h);
  }

  const v = normalizeVendor(vendor);
  const orderVia = v.contacts.filter((c) => c.roles.includes("ordering"));
  const showProducts =
    v.provides_products || (current?.length ?? 0) > 0 || past.size > 0;
  const isShared =
    v.ordering_method === "online" && v.online_account_type === "shared";
  const events = (loginEvents ?? []) as LoginEvent[];
  const nameOf = await loadStaffNames(supabase, [
    v.credential?.updated_by,
    ...events.map((e) => e.actor),
  ]);

  return (
    <AdminShell email={email}>
      <InventoryHeader
        title={v.name}
        description={
          <>
            {vendorTypeLabel(v)} · Vendor code{" "}
            <span className="font-mono">{v.code}</span>
            {!v.is_active ? (
              <Badge variant="outline" className="ml-2">
                Inactive
              </Badge>
            ) : null}
          </>
        }
        actions={<EditVendorButton vendor={v} />}
      />

      <div className="flex flex-col gap-8">
        <div className="grid gap-4 lg:grid-cols-2">
          <section
            aria-labelledby="vendor-info-heading"
            className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4"
          >
            <h2
              id="vendor-info-heading"
              className="text-sm font-semibold text-foreground"
            >
              Vendor details
            </h2>
            {v.website || v.phone || v.email || v.address || v.notes ? (
              <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
                {v.website ? (
                  <DetailItem label="Website" className="sm:col-span-2">
                    <ExternalAnchor href={v.website} />
                  </DetailItem>
                ) : null}
                {v.phone ? (
                  <DetailItem label="Main phone">
                    <PhoneLink phone={v.phone} />
                  </DetailItem>
                ) : null}
                {v.email ? (
                  <DetailItem label="Main email">
                    <EmailLink email={v.email} />
                  </DetailItem>
                ) : null}
                {v.address ? (
                  <DetailItem label="Address" className="sm:col-span-2">
                    {v.address}
                  </DetailItem>
                ) : null}
                {v.notes ? (
                  <DetailItem label="Vendor notes" className="sm:col-span-2">
                    {v.notes}
                  </DetailItem>
                ) : null}
              </dl>
            ) : (
              <p className="text-sm text-muted-foreground">
                No website, phone, email, or address yet. Use Edit vendor to add
                them.
              </p>
            )}
          </section>

          <section
            aria-labelledby="contacts-heading"
            className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4"
          >
            <h2
              id="contacts-heading"
              className="text-sm font-semibold text-foreground"
            >
              Contacts ({v.contacts.length})
            </h2>
            {v.contacts.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No contacts yet. Use Edit vendor to add them.
              </p>
            ) : (
              <ul className="flex flex-col divide-y divide-border">
                {v.contacts.map((c, i) => (
                  <li
                    key={i}
                    className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0"
                  >
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-sm font-medium text-foreground">
                        {c.name}
                      </span>
                      {c.roles.map((r) => (
                        <Badge
                          key={r}
                          variant="secondary"
                          className="font-normal"
                        >
                          {CONTACT_ROLE_LABELS[r]}
                        </Badge>
                      ))}
                    </div>
                    {c.title || c.company ? (
                      <span className="text-xs text-muted-foreground">
                        {[c.title, c.company].filter(Boolean).join(" · ")}
                      </span>
                    ) : null}
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
                      {c.phone ? <PhoneLink phone={c.phone} /> : null}
                      {c.email ? <EmailLink email={c.email} /> : null}
                      {!c.phone && !c.email ? (
                        <span>No phone or email</span>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        {v.provides_products ? (
          <section
            aria-labelledby="ordering-heading"
            className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4"
          >
            <h2
              id="ordering-heading"
              className="text-sm font-semibold text-foreground"
            >
              Ordering
            </h2>
            <div className="grid gap-6 lg:grid-cols-2">
              <div className="flex flex-col gap-4">
                <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
                  <DetailItem label="Method">
                    {v.ordering_method
                      ? ORDERING_METHOD_LABELS[v.ordering_method]
                      : "Not set"}
                  </DetailItem>
                  {v.account_number ? (
                    <DetailItem label="Account #">
                      {v.account_number}
                    </DetailItem>
                  ) : null}
                  {v.online_account_type ? (
                    <DetailItem label="Site account">
                      {ACCOUNT_TYPE_LABELS[v.online_account_type]}
                    </DetailItem>
                  ) : null}
                  {v.ordering_url ? (
                    <DetailItem label="Ordering site" className="sm:col-span-2">
                      <ExternalAnchor href={v.ordering_url} />
                    </DetailItem>
                  ) : null}
                  <DetailItem label="Order through" className="sm:col-span-2">
                    {orderVia.length === 0 ? (
                      <span className="text-muted-foreground">
                        No contact tagged Ordering
                      </span>
                    ) : (
                      <span className="flex flex-col gap-1">
                        {orderVia.map((c, i) => (
                          <span key={i} className="flex flex-wrap gap-x-3">
                            <span>
                              {c.name}
                              {c.company ? (
                                <span className="text-muted-foreground">
                                  {" "}
                                  ({c.company})
                                </span>
                              ) : null}
                            </span>
                            {c.phone ? <PhoneLink phone={c.phone} /> : null}
                            {c.email ? <EmailLink email={c.email} /> : null}
                          </span>
                        ))}
                      </span>
                    )}
                  </DetailItem>
                </dl>
                {isShared ? (
                  v.credential ? (
                    <VendorLoginCard
                      vendorId={v.id}
                      updatedLabel={`Updated ${formatDateTime(v.credential.updated_at)}${
                        v.credential.updated_by
                          ? ` by ${nameOf(v.credential.updated_by)}`
                          : ""
                      }.`}
                    />
                  ) : (
                    <p className="rounded-md border border-dashed border-border p-3 text-sm text-muted-foreground">
                      No shared login stored yet. Use Edit vendor to add the
                      username and password.
                    </p>
                  )
                ) : null}
                {events.length > 0 ? (
                  <div className="flex flex-col gap-1">
                    <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      Recent login activity
                    </h3>
                    <ul className="flex flex-col gap-0.5 text-xs leading-relaxed text-muted-foreground">
                      {events.map((e) => (
                        <li key={e.id}>
                          {EVENT_LABELS[e.action]} by{" "}
                          {nameOf(e.actor) ?? "unknown"} ·{" "}
                          {formatDateTime(e.created_at)}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
              <dl>
                <DetailItem label="Ordering notes">
                  {v.ordering_notes ?? (
                    <span className="text-muted-foreground">None</span>
                  )}
                </DetailItem>
              </dl>
            </div>
          </section>
        ) : null}

        {v.provides_services || services.length > 0 ? (
          <ServicesSection
            vendorId={v.id}
            services={services}
            visits={(visitRows ?? []) as ServiceVisit[]}
            locations={locations}
            serviceContacts={v.contacts.filter((c) =>
              c.roles.includes("service"),
            )}
            nameOf={await loadStaffNames(
              supabase,
              ((visitRows ?? []) as ServiceVisit[]).map((x) => x.recorded_by),
            )}
          />
        ) : null}

        {showProducts ? (
          <>
            <section aria-labelledby="current-heading">
              <h2
                id="current-heading"
                className="mb-3 text-lg font-semibold text-foreground"
              >
                Currently sourced ({current?.length ?? 0})
              </h2>
              <ProductTable
                empty="No products are currently bought from this vendor."
                rows={((current ?? []) as ProductSummary[]).map((p) => ({
                  product: p,
                  detail: sourcedSince.has(p.id)
                    ? `Since ${formatDate(sourcedSince.get(p.id)!)}`
                    : "—",
                }))}
                detailLabel="Sourced"
              />
            </section>

            <section aria-labelledby="past-heading">
              <h2
                id="past-heading"
                className="mb-3 text-lg font-semibold text-foreground"
              >
                Previously sourced ({past.size})
              </h2>
              <ProductTable
                empty="No products have moved to another vendor yet."
                rows={[...past.values()].map((h) => ({
                  product: h.products,
                  detail: `${formatDate(h.started_at)} – ${formatDate(h.ended_at!)}`,
                  extra: vendorName.get(h.products.vendor_id),
                }))}
                detailLabel="Sourced here"
                extraLabel="Now from"
              />
            </section>
          </>
        ) : null}
      </div>
    </AdminShell>
  );
}

const dayFormat = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});
const formatDay = (iso: string) =>
  dayFormat.format(new Date(`${iso}T00:00:00Z`));
const money = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});

function ServicesSection({
  vendorId,
  services,
  visits,
  locations,
  serviceContacts,
  nameOf,
}: {
  vendorId: string;
  services: VendorService[];
  visits: ServiceVisit[];
  locations: {
    id: number;
    name: string;
    timezone: string;
    is_active: boolean;
  }[];
  serviceContacts: Vendor["contacts"];
  nameOf: (id: string | null | undefined) => string | null;
}) {
  const locationById = new Map(locations.map((l) => [l.id, l]));
  const defaultToday = todayIn(locations[0]?.timezone ?? "America/New_York");
  const choosable = locations
    .filter((l) => l.is_active)
    .map(({ id, name }) => ({ id, name }));

  return (
    <section
      aria-labelledby="services-heading"
      className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2
            id="services-heading"
            className="text-sm font-semibold text-foreground"
          >
            Services ({services.length})
          </h2>
          {serviceContacts.length > 0 ? (
            <p className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-muted-foreground">
              <span>Service contact:</span>
              {serviceContacts.map((c, i) => (
                <span key={i} className="flex flex-wrap gap-x-3">
                  <span className="text-foreground">{c.name}</span>
                  {c.phone ? <PhoneLink phone={c.phone} /> : null}
                  {c.email ? <EmailLink email={c.email} /> : null}
                </span>
              ))}
            </p>
          ) : null}
        </div>
        <ServiceDialog
          vendorId={vendorId}
          locations={choosable}
          defaultStart={defaultToday}
        />
      </div>

      {services.length === 0 ? (
        <p className="rounded-md border border-dashed border-border p-4 text-sm leading-relaxed text-muted-foreground">
          No services yet. Add each contracted service, like grease trap
          cleaning or oil pickup, with how often it happens.
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {services.map((s) => {
            const location = locationById.get(s.location_id);
            const today = todayIn(location?.timezone ?? "America/New_York");
            const own = visits.filter((x) => x.service_id === s.id);
            const status = serviceStatus(s, own, today);
            const recent = own.slice(0, 5);
            return (
              <li
                key={s.id}
                className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-medium text-foreground">
                        {s.name}
                      </h3>
                      <Badge variant="secondary" className="font-normal">
                        {SERVICE_FREQUENCY_LABELS[s.frequency]}
                      </Badge>
                      {!s.is_active ? (
                        <Badge variant="outline">Inactive</Badge>
                      ) : null}
                    </div>
                    <p className="text-sm text-muted-foreground">
                      {[
                        location?.name,
                        s.cost !== null
                          ? `${money.format(s.cost)} per visit`
                          : null,
                        s.starts_on ? `Since ${formatDay(s.starts_on)}` : null,
                        s.ends_on
                          ? `Contract ends ${formatDay(s.ends_on)}`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    {s.is_active ? (
                      <LogVisitButton
                        serviceId={s.id}
                        dueOn={null}
                        today={today}
                      />
                    ) : null}
                    <ServiceDialog
                      vendorId={vendorId}
                      locations={choosable}
                      service={s}
                      defaultStart={today}
                    />
                    <DeleteServiceButton serviceId={s.id} name={s.name} />
                  </div>
                </div>

                {s.notes ? (
                  <p className="whitespace-pre-line text-sm leading-relaxed text-foreground">
                    {s.notes}
                  </p>
                ) : null}

                {s.is_active && s.frequency !== "as_needed" ? (
                  <p className="text-sm text-foreground">
                    <span className="text-muted-foreground">Next visit: </span>
                    {status.next
                      ? formatDay(status.next)
                      : "None scheduled before the contract ends"}
                  </p>
                ) : null}

                {status.open.length > 0 ? (
                  <ul
                    className="flex flex-col gap-2"
                    aria-label={`${s.name} visits needing an update`}
                  >
                    {status.open.map((due) => {
                      const label = formatDay(due);
                      const isToday = due === today;
                      return (
                        <li
                          key={due}
                          className={cn(
                            "flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2",
                            isToday
                              ? "border-border bg-muted"
                              : "border-destructive/40 bg-destructive/5",
                          )}
                        >
                          <span className="text-sm text-foreground">
                            <span
                              className={cn(
                                "font-medium",
                                !isToday && "text-destructive",
                              )}
                            >
                              {isToday ? "Due today" : "Past due"}
                            </span>{" "}
                            · {label}
                          </span>
                          <span className="flex items-center gap-1">
                            <SkipVisitButton
                              serviceId={s.id}
                              dueOn={due}
                              dueLabel={label}
                            />
                            <LogVisitButton
                              serviceId={s.id}
                              dueOn={due}
                              dueLabel={label}
                              today={today}
                              variant="default"
                            />
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                ) : null}

                {recent.length > 0 ? (
                  <div className="flex flex-col gap-1">
                    <h4 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      Recent visits
                    </h4>
                    <ul className="flex flex-col">
                      {recent.map((x) => {
                        const label =
                          x.status === "done"
                            ? `Done ${formatDay(x.done_on!)}`
                            : `Skipped ${formatDay(x.due_on!)}`;
                        const by = nameOf(x.recorded_by);
                        return (
                          <li
                            key={x.id}
                            className="flex flex-wrap items-center justify-between gap-x-3 text-sm"
                          >
                            <span className="py-1 leading-relaxed">
                              <span
                                className={
                                  x.status === "skipped"
                                    ? "text-muted-foreground"
                                    : "text-foreground"
                                }
                              >
                                {label}
                              </span>
                              {x.status === "done" &&
                              x.due_on &&
                              x.due_on !== x.done_on ? (
                                <span className="text-muted-foreground">
                                  {" "}
                                  (scheduled {formatDay(x.due_on)})
                                </span>
                              ) : null}
                              {x.status === "done" && !x.due_on ? (
                                <span className="text-muted-foreground">
                                  {" "}
                                  (extra visit)
                                </span>
                              ) : null}
                              {x.notes ? (
                                <span className="text-muted-foreground">
                                  {" "}
                                  · {x.notes}
                                </span>
                              ) : null}
                              {by ? (
                                <span className="text-muted-foreground">
                                  {" "}
                                  · {by}
                                </span>
                              ) : null}
                            </span>
                            <RemoveVisitButton visitId={x.id} label={label} />
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function ProductTable({
  rows,
  empty,
  detailLabel,
  extraLabel,
}: {
  rows: { product: ProductSummary; detail: string; extra?: string }[];
  empty: string;
  detailLabel: string;
  extraLabel?: string;
}) {
  const columns = extraLabel ? 6 : 5;
  return (
    <div className="overflow-x-auto rounded-lg border border-border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Product</TableHead>
            <TableHead>Category</TableHead>
            <TableHead>{detailLabel}</TableHead>
            {extraLabel ? <TableHead>{extraLabel}</TableHead> : null}
            <TableHead>Status</TableHead>
            <TableHead>
              <span className="sr-only">History</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 ? (
            <TableRow>
              <TableCell
                colSpan={columns}
                className="py-6 text-center text-muted-foreground"
              >
                {empty}
              </TableCell>
            </TableRow>
          ) : (
            rows.map(({ product: p, detail, extra }) => (
              <TableRow key={p.id}>
                <TableCell>
                  <span className="font-medium text-foreground">{p.name}</span>
                  <span className="block text-xs leading-relaxed text-muted-foreground">
                    {p.brand}
                  </span>
                  <span className="block text-xs leading-relaxed text-muted-foreground">
                    {p.container_size}
                  </span>
                  <span className="block font-mono text-xs leading-relaxed text-muted-foreground">
                    {p.sku}
                  </span>
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  {p.category}
                </TableCell>
                <TableCell className="whitespace-nowrap text-muted-foreground">
                  {detail}
                </TableCell>
                {extraLabel ? (
                  <TableCell>
                    <Link
                      href={`/admin/inventory/vendors/${p.vendor_id}`}
                      className="text-foreground underline-offset-4 hover:underline"
                    >
                      {extra ?? "—"}
                    </Link>
                  </TableCell>
                ) : null}
                <TableCell>
                  <ProductStatusBadge status={p.status} />
                </TableCell>
                <TableCell className="text-right">
                  <Link
                    href={`/admin/inventory/products/${p.id}`}
                    className="text-sm text-foreground underline-offset-4 hover:underline"
                  >
                    History
                  </Link>
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  );
}
