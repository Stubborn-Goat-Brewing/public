-- Service contracts for service vendors (grease trap cleaning, oil recycling, etc.) and a log of
-- each visit. Scheduled dates are computed from starts_on + frequency; only outcomes are stored.

create table public.vendor_services (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid not null references public.vendors (id) on delete cascade,
  location_id smallint not null references public.locations (id),
  name text not null,
  frequency text not null,
  starts_on date,
  ends_on date,
  cost numeric(10, 2),
  notes text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint vendor_services_name_check check (char_length(trim(name)) between 1 and 120),
  constraint vendor_services_frequency_check check (frequency = any (array[
    'weekly', 'every_2_weeks', 'monthly', 'every_2_months', 'quarterly', 'every_6_months', 'yearly', 'as_needed'])),
  constraint vendor_services_starts_check check (frequency = 'as_needed' or starts_on is not null),
  constraint vendor_services_dates_check check (ends_on is null or starts_on is null or ends_on >= starts_on),
  constraint vendor_services_cost_check check (cost is null or (cost >= 0 and cost < 100000000)),
  constraint vendor_services_notes_check check (notes is null or char_length(notes) <= 2000)
);

create index vendor_services_vendor_idx on public.vendor_services (vendor_id);
create index vendor_services_location_idx on public.vendor_services (location_id) where is_active;

create table public.vendor_service_visits (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.vendor_services (id) on delete cascade,
  due_on date,
  status text not null,
  done_on date,
  notes text,
  recorded_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  constraint vendor_service_visits_status_check check (status = any (array['done', 'skipped'])),
  constraint vendor_service_visits_done_check check (status <> 'done' or done_on is not null),
  constraint vendor_service_visits_skip_check
    check (status <> 'skipped' or (due_on is not null and done_on is null and char_length(trim(coalesce(notes, ''))) >= 3)),
  constraint vendor_service_visits_notes_check check (notes is null or char_length(notes) <= 500)
);

create unique index vendor_service_visits_due_idx on public.vendor_service_visits (service_id, due_on)
  where due_on is not null;
create index vendor_service_visits_service_idx on public.vendor_service_visits (service_id, created_at desc);

create trigger vendor_services_touch before update on public.vendor_services
  for each row execute function public.inventory_touch_updated_at();
create trigger audit_vendor_services after insert or delete or update on public.vendor_services
  for each row execute function public.audit_row_change('id');
create trigger audit_vendor_service_visits after insert or delete or update on public.vendor_service_visits
  for each row execute function public.audit_row_change('id');

alter table public.vendor_services enable row level security;
alter table public.vendor_service_visits enable row level security;

create policy vendor_services_select on public.vendor_services for select to authenticated
  using (public.can_view_inventory());
create policy vendor_services_insert on public.vendor_services for insert to authenticated
  with check (public.has_permission('inventory.manage'));
create policy vendor_services_update on public.vendor_services for update to authenticated
  using (public.has_permission('inventory.manage')) with check (public.has_permission('inventory.manage'));
create policy vendor_services_delete on public.vendor_services for delete to authenticated
  using (public.has_permission('inventory.manage'));

create policy vendor_service_visits_select on public.vendor_service_visits for select to authenticated
  using (public.can_view_inventory());
create policy vendor_service_visits_insert on public.vendor_service_visits for insert to authenticated
  with check (public.has_permission('inventory.manage') and recorded_by = auth.uid());
create policy vendor_service_visits_delete on public.vendor_service_visits for delete to authenticated
  using (public.has_permission('inventory.manage'));

grant select, insert, update, delete on public.vendor_services to authenticated;
grant select, insert, delete on public.vendor_service_visits to authenticated;
grant all on public.vendor_services, public.vendor_service_visits to service_role;
