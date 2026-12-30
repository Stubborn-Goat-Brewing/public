-- Company legal details on the organization, and weekly operating hours per location.

alter table public.organizations
  add column legal_name text,
  add column dba_name text,
  add column fein text,
  add constraint organizations_legal_name_check check (legal_name is null or char_length(trim(legal_name)) between 1 and 200),
  add constraint organizations_dba_name_check check (dba_name is null or char_length(trim(dba_name)) between 1 and 200),
  add constraint organizations_fein_check check (fein is null or fein ~ '^\d{2}-\d{7}$');

-- One row per open weekday (0 = Sunday). A missing weekday means closed that day.
-- closes_at earlier than opens_at means the location closes after midnight.
create table public.location_hours (
  id uuid primary key default gen_random_uuid(),
  location_id smallint not null references public.locations (id) on delete cascade,
  weekday smallint not null,
  opens_at time not null,
  closes_at time not null,
  created_at timestamptz not null default now(),
  constraint location_hours_weekday_check check (weekday between 0 and 6),
  constraint location_hours_span_check check (opens_at <> closes_at),
  constraint location_hours_unique unique (location_id, weekday)
);

create trigger audit_location_hours after insert or delete or update on public.location_hours
  for each row execute function public.audit_row_change('id');

alter table public.location_hours enable row level security;

create policy location_hours_select on public.location_hours for select to authenticated
  using (public.is_admin());

grant select on public.location_hours to authenticated;
grant all on public.location_hours to service_role;

create function public.save_company_profile(p_legal_name text, p_dba_name text, p_fein text)
returns void
language plpgsql security definer
set search_path to ''
as $$
begin
  perform public.assert_permission('settings.manage');
  update public.organizations
     set legal_name = nullif(trim(p_legal_name), ''),
         dba_name = nullif(trim(p_dba_name), ''),
         fein = nullif(trim(p_fein), ''),
         updated_at = now()
   where id = public.default_organization_id();
  if not found then raise exception 'Organization not found.' using errcode = 'P0002'; end if;
end;
$$;

-- Replaces a location's weekly hours in one transaction.
-- p_hours: [{"weekday": 1, "opens_at": "15:00", "closes_at": "22:00"}, ...]
create function public.save_location_hours(p_location_id smallint, p_hours jsonb)
returns void
language plpgsql security definer
set search_path to ''
as $$
begin
  perform public.assert_permission('settings.manage');
  if not exists (select 1 from public.locations where id = p_location_id) then
    raise exception 'Location not found.' using errcode = 'P0002';
  end if;
  if jsonb_typeof(coalesce(p_hours, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_hours, '[]'::jsonb)) > 7 then
    raise exception 'Invalid hours.' using errcode = '22023';
  end if;

  delete from public.location_hours where location_id = p_location_id;
  insert into public.location_hours (location_id, weekday, opens_at, closes_at)
  select p_location_id, h.weekday, h.opens_at, h.closes_at
    from jsonb_to_recordset(coalesce(p_hours, '[]'::jsonb)) as h(weekday smallint, opens_at time, closes_at time);
end;
$$;

revoke all on function public.save_company_profile(text, text, text) from public;
grant execute on function public.save_company_profile(text, text, text) to authenticated, service_role;
revoke all on function public.save_location_hours(smallint, jsonb) from public;
grant execute on function public.save_location_hours(smallint, jsonb) to authenticated, service_role;
