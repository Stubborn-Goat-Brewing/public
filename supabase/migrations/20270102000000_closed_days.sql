-- Days a location is closed (holidays, private buyouts, maintenance). A null
-- location_id means every location is closed.
create table public.closed_days (
  id uuid primary key default gen_random_uuid(),
  location_id smallint references public.locations (id) on delete cascade,
  starts_on date not null,
  ends_on date not null,
  name text not null,
  notes text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint closed_days_name_check check (char_length(trim(name)) between 1 and 120),
  constraint closed_days_dates_check check (ends_on >= starts_on and ends_on - starts_on <= 366),
  constraint closed_days_notes_check check (notes is null or char_length(notes) <= 500)
);

create index closed_days_range_idx on public.closed_days (starts_on, ends_on);

create trigger closed_days_touch before update on public.closed_days
  for each row execute function public.inventory_touch_updated_at();
create trigger audit_closed_days after insert or delete or update on public.closed_days
  for each row execute function public.audit_row_change('id');

alter table public.closed_days enable row level security;

create policy closed_days_select on public.closed_days for select to authenticated
  using (public.is_admin());
create policy closed_days_insert on public.closed_days for insert to authenticated
  with check (public.has_permission('settings.manage'));
create policy closed_days_update on public.closed_days for update to authenticated
  using (public.has_permission('settings.manage')) with check (public.has_permission('settings.manage'));
create policy closed_days_delete on public.closed_days for delete to authenticated
  using (public.has_permission('settings.manage'));

grant select, insert, update, delete on public.closed_days to authenticated;
grant all on public.closed_days to service_role;
