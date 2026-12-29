-- Checklists are defined once (what to count) and scheduled separately per location (when, who).
-- Additive only: count_routines stays the schedule table and keeps a trigger-synced copy of its
-- checklist's definition, so existing functions (start_count_v2, routine_check_list, crons) and the
-- current production editor keep working unchanged.

create table public.inventory_checklists (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.default_organization_id() references public.organizations(id),
  name text not null check (char_length(trim(name)) between 1 and 80),
  checklist_type text not null check (checklist_type in ('check', 'count')),
  category_ids smallint[] not null default '{}'::smallint[],
  include_perishables boolean not null default false,
  include_stations boolean not null default false,
  critical_only boolean not null default false,
  is_active boolean not null default true,
  sort_order smallint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.inventory_checklists enable row level security;
create policy inventory_checklists_select on public.inventory_checklists for select to authenticated
  using (public.can_view_inventory());
create policy inventory_checklists_insert on public.inventory_checklists for insert to authenticated
  with check (public.has_permission('inventory.manage'));
create policy inventory_checklists_update on public.inventory_checklists for update to authenticated
  using (public.has_permission('inventory.manage')) with check (public.has_permission('inventory.manage'));
create policy inventory_checklists_delete on public.inventory_checklists for delete to authenticated
  using (public.has_permission('inventory.manage'));
revoke all on table public.inventory_checklists from anon;
grant select, insert, update, delete on table public.inventory_checklists to authenticated;
grant all on table public.inventory_checklists to service_role;

create trigger inventory_checklists_touch before update on public.inventory_checklists
  for each row execute function public.inventory_touch_updated_at();
create trigger audit_inventory_checklists after insert or delete or update on public.inventory_checklists
  for each row execute function public.audit_row_change('id');

alter table public.count_routines
  add column checklist_id uuid references public.inventory_checklists(id) on delete restrict,
  add column assignee_role_key text references public.staff_roles(key) on delete set null,
  add column grace_days smallint not null default 0 check (grace_days between 0 and 14),
  add constraint count_routines_one_assignee check (default_assignee_id is null or assignee_role_key is null);
create index count_routines_checklist_idx on public.count_routines (checklist_id);

alter table public.routine_runs
  add column skip_reason text check (skip_reason is null or char_length(skip_reason) <= 300);

alter table public.inventory_counts
  add column checklist_id uuid references public.inventory_checklists(id) on delete set null;

-- Keeps a schedule's copy of the definition in step with its checklist.
create function public.count_routines_checklist_sync() returns trigger
  language plpgsql security definer set search_path to '' as $$
declare c public.inventory_checklists;
begin
  if new.checklist_id is null then
    -- A schedule saved without a checklist (the legacy editor) gets its own checklist.
    insert into public.inventory_checklists (name, checklist_type, category_ids, include_perishables, include_stations, critical_only)
    values (new.name, new.routine_type, new.category_ids, new.include_perishables, new.include_stations, new.critical_only)
    returning id into new.checklist_id;
    return new;
  end if;

  if tg_op = 'UPDATE' and new.checklist_id = old.checklist_id and pg_trigger_depth() = 1
     and (new.name, new.routine_type, new.category_ids, new.include_perishables, new.include_stations, new.critical_only)
         is distinct from (old.name, old.routine_type, old.category_ids, old.include_perishables, old.include_stations, old.critical_only) then
    -- The legacy editor changed the definition on the schedule itself: carry it to the checklist
    -- (and its other schedules), skipping this row, which is mid-update.
    perform set_config('app.checklist_sync_routine', new.id::text, true);
    update public.inventory_checklists
       set name = new.name, checklist_type = new.routine_type, category_ids = new.category_ids,
           include_perishables = new.include_perishables, include_stations = new.include_stations,
           critical_only = new.critical_only
     where id = new.checklist_id;
    perform set_config('app.checklist_sync_routine', '', true);
    return new;
  end if;

  select * into c from public.inventory_checklists where id = new.checklist_id;
  new.name := c.name;
  new.routine_type := c.checklist_type;
  new.category_ids := c.category_ids;
  new.include_perishables := c.include_perishables;
  new.include_stations := c.include_stations;
  new.critical_only := c.critical_only;
  return new;
end $$;

create trigger count_routines_checklist_sync before insert or update on public.count_routines
  for each row execute function public.count_routines_checklist_sync();

create function public.inventory_checklists_cascade() returns trigger
  language plpgsql security definer set search_path to '' as $$
begin
  update public.count_routines r
     set name = new.name, routine_type = new.checklist_type, category_ids = new.category_ids,
         include_perishables = new.include_perishables, include_stations = new.include_stations,
         critical_only = new.critical_only
   where r.checklist_id = new.id
     and r.id::text is distinct from nullif(current_setting('app.checklist_sync_routine', true), '');
  return null;
end $$;

create trigger inventory_checklists_cascade after update on public.inventory_checklists
  for each row execute function public.inventory_checklists_cascade();

-- Backfill: every existing schedule gets its own checklist via the sync trigger.
update public.count_routines set checklist_id = null where checklist_id is null;
update public.count_routines set grace_days = case frequency when 'weekly' then 2 when 'monthly' then 3 else 0 end;

-- Full inventory becomes an ordinary checklist (every category, no schedule).
insert into public.inventory_checklists (name, checklist_type, category_ids, sort_order)
select 'Full inventory', 'count', '{}', 100
 where not exists (select 1 from public.inventory_checklists where checklist_type = 'count' and category_ids = '{}');

-- Start a count from a checklist. If this checklist is scheduled here and a run is due, the count
-- is attached to that run, so finishing it completes the scheduled item.
create function public.start_checklist_count(p_location_id smallint, p_checklist_id uuid) returns uuid
  language plpgsql security definer set search_path to '' as $$
declare c public.inventory_checklists; v_id uuid; v_run uuid;
        v_today date := (now() at time zone 'America/New_York')::date;
begin
  perform public.assert_permission('inventory.count');
  select * into c from public.inventory_checklists where id = p_checklist_id and is_active;
  if not found then raise exception 'That checklist is not available.' using errcode = 'P0002'; end if;
  if c.checklist_type <> 'count' then
    raise exception 'Quick checks are done from Checklists, not as an inventory count.' using errcode = '22023';
  end if;

  select id into v_id from public.inventory_counts where location_id = p_location_id and status = 'draft';
  if v_id is not null then return v_id; end if;

  perform public.create_due_routine_runs(p_location_id);
  select rr.id into v_run
    from public.routine_runs rr
    join public.count_routines cr on cr.id = rr.routine_id
   where cr.checklist_id = p_checklist_id and cr.location_id = p_location_id and cr.is_active
     and rr.completed_at is null and rr.skipped_at is null and rr.count_id is null and rr.due_on <= v_today
   order by rr.due_on desc
   limit 1;

  if v_run is not null then
    v_id := public.start_count_v2(p_location_id, 'full', null, null, v_run);
  else
    v_id := public.start_count_v2(p_location_id, 'partial', null, nullif(c.category_ids, '{}'::smallint[]), null);
  end if;
  update public.inventory_counts set checklist_id = p_checklist_id where id = v_id and checklist_id is null;
  return v_id;
end $$;

-- Skip a due run with a required reason. Completed runs still go through delete_routine_run.
create function public.skip_routine_run(p_run_id uuid, p_reason text) returns void
  language plpgsql security definer set search_path to '' as $$
declare v public.routine_runs; v_reason text := nullif(trim(p_reason), '');
begin
  perform public.assert_permission('inventory.manage');
  if v_reason is null or char_length(v_reason) < 3 then
    raise exception 'Add a reason for skipping.' using errcode = '22023'; end if;
  if char_length(v_reason) > 300 then
    raise exception 'Keep the reason under 300 characters.' using errcode = '22023'; end if;
  select * into v from public.routine_runs where id = p_run_id for update;
  if not found then raise exception 'Checklist not found.' using errcode = 'P0002'; end if;
  if v.count_id is not null then
    raise exception 'This scheduled count has a count attached. Delete the count instead.' using errcode = 'P0001'; end if;
  if v.completed_at is not null then raise exception 'That checklist is already done.' using errcode = 'P0001'; end if;
  if v.skipped_at is not null then return; end if;
  update public.routine_runs
     set skipped_at = now(), skipped_by_email = coalesce(auth.jwt()->>'email', 'unknown'), skip_reason = v_reason
   where id = p_run_id;
end $$;

-- Everyone who should hear about a role-assigned run (cron emails only).
create function public.routine_run_role_recipients(p_run_ids uuid[])
  returns table(run_id uuid, email text, display_name text)
  language sql stable security definer set search_path to '' as $$
  select distinct rr.id, a.email, a.display_name
    from public.routine_runs rr
    join public.count_routines cr on cr.id = rr.routine_id and cr.assignee_role_key is not null
    join public.person_roles pr on pr.role_key = cr.assignee_role_key
                               and (pr.location_id is null or pr.location_id = cr.location_id)
    join public.people pe on pe.id = pr.person_id and pe.status = 'active'
    join public.admin_users a on a.user_id = pe.user_id and a.is_active
   where rr.id = any(p_run_ids) and rr.assignee_id is null and public.is_assignable_staff(a.user_id)
$$;

revoke all on function public.count_routines_checklist_sync() from public, anon, authenticated;
revoke all on function public.inventory_checklists_cascade() from public, anon, authenticated;
revoke all on function public.start_checklist_count(smallint, uuid) from public, anon;
revoke all on function public.skip_routine_run(uuid, text) from public, anon;
revoke all on function public.routine_run_role_recipients(uuid[]) from public, anon, authenticated;
grant execute on function public.start_checklist_count(smallint, uuid) to authenticated, service_role;
grant execute on function public.skip_routine_run(uuid, text) to authenticated, service_role;
grant execute on function public.routine_run_role_recipients(uuid[]) to service_role;
