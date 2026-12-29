-- Counts become the source of truth for anything that happened before their cutoff.
--
-- A finalized count writes a fixed adjustment (counted - expected). If a delivery, waste,
-- or transfer is recorded afterward but dated before the cutoff, the bottles were already
-- on the shelf (or already gone) when the count happened, so adding the movement would
-- count it twice. Each such late entry now gets an equal and opposite adjustment on the
-- earliest finalized count that covered it, so stock after that count stays what was counted.
--
-- Finalizing a count no longer asks for a note or a manager when there are large
-- differences. Differences are reviewed afterward through count_variance_report.

create or replace function public._count_covers(p_count_id uuid, p_product_id uuid, p_area_id uuid)
returns boolean
language sql stable security definer
set search_path to ''
as $$
  -- Mirrors _count_targets: a counted line covers its own area, and a fully counted
  -- product covers every other area in the count's scope (those were set to zero).
  select exists (
           select 1 from public.inventory_count_lines l
            where l.count_id = p_count_id and l.product_id = p_product_id
              and l.area_id is not distinct from p_area_id and l.qty_base is not null)
      or (exists (select 1 from public.inventory_count_lines l
                   where l.count_id = p_count_id and l.product_id = p_product_id)
          and not exists (select 1 from public.inventory_count_lines l
                           where l.count_id = p_count_id and l.product_id = p_product_id and l.qty_base is null)
          and exists (select 1 from public.inventory_counts c
                       where c.id = p_count_id
                         and (coalesce(cardinality(c.scope_area_ids), 0) = 0 or p_area_id = any(c.scope_area_ids))))
$$;

revoke all on function public._count_covers(uuid, uuid, uuid) from public;

create or replace function public.stock_movements_absorb_into_count()
returns trigger
language plpgsql security definer
set search_path to ''
as $$
declare v_count record;
begin
  -- Corrections are deliberate fixes and must still change stock.
  if new.movement_type in ('count_adjustment', 'correction') or new.condition <> 'usable' or new.count_id is not null then
    return null;
  end if;

  select c.id, c.cutoff_at into v_count
    from public.inventory_counts c
   where c.location_id = new.location_id
     and c.status = 'submitted'
     and c.cutoff_at is not null
     and c.cutoff_at >= new.occurred_at
     and public._count_covers(c.id, new.product_id, new.area_id)
   order by c.cutoff_at asc
   limit 1;
  if not found then return null; end if;

  insert into public.stock_movements (product_id, location_id, area_id, condition, qty_base, movement_type, reason, notes,
                                      occurred_at, count_id, user_id, user_email, idempotency_key)
  values (new.product_id, new.location_id, new.area_id, 'usable', -new.qty_base, 'count_adjustment', 'Count',
          'Already reflected in this count: ' || replace(new.movement_type, '_', ' ') || ' recorded after the count was finalized.',
          v_count.cutoff_at, v_count.id, new.user_id, new.user_email, 'count-absorb:' || new.id);
  return null;
end $$;

revoke all on function public.stock_movements_absorb_into_count() from public;

create or replace function public.stock_movements_release_from_count()
returns trigger
language plpgsql security definer
set search_path to ''
as $$
begin
  if old.movement_type <> 'count_adjustment' then
    delete from public.stock_movements where idempotency_key = 'count-absorb:' || old.id;
  end if;
  return null;
end $$;

revoke all on function public.stock_movements_release_from_count() from public;

drop trigger if exists stock_movements_absorb_into_count on public.stock_movements;
create trigger stock_movements_absorb_into_count
  after insert on public.stock_movements
  for each row execute function public.stock_movements_absorb_into_count();

drop trigger if exists stock_movements_release_from_count on public.stock_movements;
create trigger stock_movements_release_from_count
  after delete on public.stock_movements
  for each row execute function public.stock_movements_release_from_count();

create or replace function public.finalize_count(p_count_id uuid, p_note text default null::text)
returns jsonb
language plpgsql security definer
set search_path to ''
as $$
#variable_conflict use_column
declare v_count public.inventory_counts%rowtype; v_flagged int; v_counted int; v_adj int; v_actor record;
begin
  perform public.assert_permission('inventory.count');
  if p_note is not null and char_length(p_note) > 1000 then raise exception 'Keep the note under 1,000 characters.' using errcode='22023'; end if;

  select * into v_count from public.inventory_counts where id = p_count_id for update;
  if not found then raise exception 'Count not found.' using errcode='P0002'; end if;
  if v_count.status <> 'draft' then raise exception 'This count has already been finalized.' using errcode='P0001'; end if;
  if v_count.count_version <> 2 then raise exception 'Use the original count sheet for this count.' using errcode='P0001'; end if;

  select count(*) filter (where r.flagged), count(*) filter (where r.lines_counted > 0)
    into v_flagged, v_counted from public.count_review(p_count_id) r;
  if v_counted = 0 then raise exception 'Count at least one item before finalizing.' using errcode='P0001'; end if;

  update public.inventory_count_lines cl set expected_qty = t.balance
    from public._count_targets(p_count_id) t
   where cl.count_id = p_count_id and cl.product_id = t.product_id and cl.area_id is not distinct from t.area_id;
  update public.inventory_count_lines cl
     set flag = case when cl.qty_base is null then 'not_counted'
                     when exists (select 1 from public.count_review(p_count_id) r where r.product_id = cl.product_id and r.flagged) then 'variance' end
   where cl.count_id = p_count_id;

  select * into v_actor from public._stock_actor();
  insert into public.stock_movements (product_id, location_id, area_id, condition, qty_base, movement_type, reason, notes,
                                      occurred_at, count_id, user_id, user_email, idempotency_key)
  select t.product_id, v_count.location_id, t.area_id, 'usable', t.target - t.balance, 'count_adjustment', 'Count',
         nullif(trim(p_note), ''), v_count.cutoff_at, p_count_id, v_actor.uid, v_actor.email, 'count:' || p_count_id
    from public._count_targets(p_count_id) t where t.target - t.balance <> 0;
  get diagnostics v_adj = row_count;

  update public.inventory_counts
     set status = 'submitted', submitted_at = now(), submitted_by = auth.uid(), submitted_by_email = auth.jwt()->>'email',
         notes = coalesce(nullif(trim(p_note), ''), notes), updated_at = now()
   where id = p_count_id;

  if v_count.routine_run_id is not null then
    update public.routine_runs set completed_at = now(), completed_by_email = v_actor.email, count_id = p_count_id
     where id = v_count.routine_run_id and completed_at is null;
  end if;

  return jsonb_build_object('adjustments', v_adj, 'flagged', v_flagged, 'counted', v_counted);
end $$;

-- One row per counted product in a finalized count, with what explains the difference.
-- variance is the adjustment written at finalize; absorbed is stock recorded later but
-- dated before the cutoff, which was already on the shelf when it was counted.
-- received/losses/transfers cover the period since the previous count of the same item.
create or replace function public.count_variance_report(p_count_id uuid)
returns table(product_id uuid, product_label text, base_unit text, counted numeric, expected numeric, variance numeric,
              absorbed numeric, flagged boolean, period_start timestamptz, received numeric, losses numeric,
              transfers numeric, pending numeric)
language sql stable security definer
set search_path to ''
as $$
  with c as (
    select id, location_id, cutoff_at from public.inventory_counts
     where id = p_count_id and status = 'submitted' and cutoff_at is not null),
  l as (
    select cl.product_id, sum(cl.qty_base) counted, coalesce(bool_or(cl.flag = 'variance'), false) flagged
      from public.inventory_count_lines cl
     where cl.count_id = p_count_id
     group by 1 having count(cl.qty_base) > 0),
  adj as (
    select m.product_id,
           coalesce(sum(m.qty_base) filter (where m.idempotency_key = 'count:' || p_count_id), 0) v,
           coalesce(sum(-m.qty_base) filter (where m.idempotency_key like 'count-absorb:%'), 0) a
      from public.stock_movements m
     where m.count_id = p_count_id
     group by 1)
  select l.product_id,
         trim(concat_ws(' ', p.brand, p.name)),
         coalesce(p.base_unit, 'each'),
         l.counted,
         l.counted - coalesce(adj.v, 0),
         coalesce(adj.v, 0),
         coalesce(adj.a, 0),
         l.flagged,
         prev.cutoff_at,
         coalesce(mv.received, 0),
         coalesce(mv.losses, 0),
         coalesce(mv.transfers, 0),
         coalesce(po.pending, 0)
    from l
    cross join c
    join public.products p on p.id = l.product_id
    left join adj on adj.product_id = l.product_id
    left join lateral (
      select pc.cutoff_at from public.inventory_counts pc
       where pc.location_id = c.location_id and pc.status = 'submitted' and pc.id <> c.id
         and pc.cutoff_at < c.cutoff_at
         and exists (select 1 from public.inventory_count_lines x
                      where x.count_id = pc.id and x.product_id = l.product_id and x.qty_base is not null)
       order by pc.cutoff_at desc limit 1) prev on true
    left join lateral (
      select sum(m.qty_base) filter (where m.movement_type = 'receipt') received,
             sum(m.qty_base) filter (where m.movement_type in
               ('consumption', 'waste', 'spoilage', 'spill', 'breakage', 'loss', 'retirement', 'supplier_return')) losses,
             sum(m.qty_base) filter (where m.movement_type in ('transfer_in', 'transfer_out')) transfers
        from public.stock_movements m
       where m.location_id = c.location_id and m.product_id = l.product_id and m.condition = 'usable'
         and m.occurred_at <= c.cutoff_at
         and (prev.cutoff_at is null or m.occurred_at > prev.cutoff_at)) mv on true
    left join lateral (
      select sum(s.outstanding_base) pending from public.po_line_status s
       where s.location_id = c.location_id and s.product_id = l.product_id and s.status = 'ordered') po on true
   where public.can_view_inventory()
$$;

revoke all on function public.count_variance_report(uuid) from public;
grant execute on function public.count_variance_report(uuid) to authenticated, service_role;
