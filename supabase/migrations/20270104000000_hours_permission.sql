-- Operating hours and closed days get their own permission so they can be delegated
-- (e.g. to an operations manager) without granting access to the company's legal identity.

insert into public.staff_permissions (key, label, description, sort_order)
values ('hours.manage', 'Manage hours and closed days',
        'Set each location''s weekly operating hours and add or remove holidays and other closed days.', 11)
on conflict (key) do update set label = excluded.label, description = excluded.description;

drop policy closed_days_insert on public.closed_days;
drop policy closed_days_update on public.closed_days;
drop policy closed_days_delete on public.closed_days;

create policy closed_days_insert on public.closed_days for insert to authenticated
  with check (public.has_permission('hours.manage'));
create policy closed_days_update on public.closed_days for update to authenticated
  using (public.has_permission('hours.manage')) with check (public.has_permission('hours.manage'));
create policy closed_days_delete on public.closed_days for delete to authenticated
  using (public.has_permission('hours.manage'));

create or replace function public.save_location_hours(p_location_id smallint, p_hours jsonb)
returns void
language plpgsql security definer
set search_path to ''
as $$
begin
  perform public.assert_permission('hours.manage');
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
