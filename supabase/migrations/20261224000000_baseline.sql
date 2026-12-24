-- Baseline: full structure of the live database as of 2026-12-24 (no business data).
-- Applies to an empty Supabase project. Later changes go in new files in this folder.

--
-- PostgreSQL database dump
--


-- Dumped from database version 17.6
-- Dumped by pg_dump version 17.12

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA IF NOT EXISTS public;


--
-- Name: occurrence_type; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.occurrence_type AS ENUM (
    'point_in_time',
    'all_day',
    'multi_day',
    'recurring'
);


--
-- Name: recurrence_frequency; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.recurrence_frequency AS ENUM (
    'daily',
    'weekly',
    'monthly',
    'yearly'
);


--
-- Name: _check_payment_total(numeric, numeric); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._check_payment_total(p_total numeric, p_new_paid numeric) RETURNS void
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO ''
    AS $_$
begin
  if p_new_paid < -0.005 then
    raise exception 'Refunds can''t exceed what was paid.' using errcode = '22023';
  end if;
  if p_total is not null and p_new_paid > p_total + 0.005 then
    raise exception 'Payments would total $%, more than the invoice total of $%. Enter no more than the balance.',
      to_char(p_new_paid, 'FM999999990.00'), to_char(p_total, 'FM999999990.00') using errcode = '22023';
  end if;
end $_$;


--
-- Name: _count_targets(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._count_targets(p_count_id uuid) RETURNS TABLE(product_id uuid, area_id uuid, target numeric, balance numeric)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  with c as (
    select location_id, cutoff_at, scope_area_ids, coalesce(cardinality(scope_area_ids), 0) = 0 all_areas
      from public.inventory_counts where id = p_count_id),
  l as (select cl.product_id, cl.area_id, cl.qty_base from public.inventory_count_lines cl where cl.count_id = p_count_id),
  pp as (select l.product_id, count(*) n, count(l.qty_base) k from l group by 1),
  b as (
    select m.product_id, m.area_id, sum(m.qty_base) q
      from public.stock_movements m join c on m.location_id = c.location_id
     where m.condition = 'usable' and m.occurred_at <= c.cutoff_at
       and m.product_id in (select pp.product_id from pp where pp.k > 0)
     group by 1, 2),
  counted as (select l.product_id, l.area_id, l.qty_base target from l where l.qty_base is not null),
  residual as (
    select b.product_id, b.area_id, 0::numeric target
      from b join pp on pp.product_id = b.product_id and pp.k = pp.n cross join c
     where not exists (select 1 from l where l.product_id = b.product_id and l.area_id is not distinct from b.area_id)
       and (c.all_areas or b.area_id = any(c.scope_area_ids)))
  select t.product_id, t.area_id, t.target, coalesce(b.q, 0)
    from (select * from counted union all select * from residual) t
    left join b on b.product_id = t.product_id and b.area_id is not distinct from t.area_id
$$;


--
-- Name: _est_cost_per_base(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._est_cost_per_base(p_product_id uuid, p_vendor_id uuid) RETURNS numeric
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  select coalesce(
    (select vp.unit_cost / nullif(coalesce(iu.factor, 1), 0)
       from public.vendor_products vp left join public.item_units iu on iu.id = vp.purchase_unit_id
      where vp.product_id = p_product_id and vp.vendor_id = p_vendor_id and vp.unit_cost is not null),
    (select h.cost_per_each / nullif(public._legacy_each_factor(h.product_id, h.units_per_case), 0)
       from public.product_price_history h where h.product_id = p_product_id
      order by (h.vendor_id = p_vendor_id) desc, h.invoice_date desc, h.created_at desc limit 1),
    (select bp.default_unit_cost from public.products bp where bp.id = p_product_id))
$$;


--
-- Name: _fmt_num(numeric); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._fmt_num(p numeric) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $_$
  select case when p is null then null
              when round(p, 2) = trunc(round(p, 2)) then trunc(round(p, 2))::bigint::text
              else regexp_replace(round(p, 2)::text, '0+$', '') end
$_$;


--
-- Name: _format_base_qty(uuid, numeric); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._format_base_qty(p_product_id uuid, p_base numeric) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  with p as (select coalesce(base_unit, 'each') as base_unit from public.products where id = p_product_id),
  u as (select name, factor, is_count_unit from public.item_units where product_id = p_product_id and factor > 0),
  cs as (select name, factor from u where lower(name) = 'case' order by factor limit 1),
  it as (
    select name, factor from u
     where lower(name) <> 'case' and factor < coalesce((select factor from cs), 'infinity'::numeric)
     order by is_count_unit desc, factor asc limit 1),
  item as (
    select coalesce((select name from it), (select base_unit from p), 'unit') as name,
           coalesce((select factor from it), 1) as factor),
  q as (
    select coalesce(p_base, 0) / item.factor as items, item.name,
           cs.factor as case_factor, cs.name as case_name,
           floor(coalesce(p_base, 0) / cs.factor + 0.000001) as cases
      from item left join cs on true)
  select public._fmt_num(q.items) || ' ' || public._unit_plural(q.name, q.items) ||
         case when q.case_factor is not null and q.cases >= 1 and q.case_factor > (select factor from item) then
           ' (' || public._fmt_num(q.cases) || ' ' || public._unit_plural(q.case_name, q.cases) ||
           case when abs(coalesce(p_base, 0) - q.cases * q.case_factor) > 0.0001 then
             ' + ' || public._fmt_num((coalesce(p_base, 0) - q.cases * q.case_factor) / (select factor from item)) || ' ' ||
             public._unit_plural(q.name, (coalesce(p_base, 0) - q.cases * q.case_factor) / (select factor from item))
           else '' end || ')'
         else '' end
    from q
$$;


--
-- Name: _invoice_flag_candidates(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._invoice_flag_candidates(p_invoice_id uuid) RETURNS TABLE(fingerprint text, kind text, detail text, invoice_line_id uuid, purchase_order_line_id uuid, other_invoice_id uuid)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $_$
  with inv as (select * from public.invoices where id = p_invoice_id),
  tol as (
    select coalesce(inv.match_tolerance_pct, s.match_tolerance_pct) as pct,
           coalesce(inv.match_tolerance_abs, s.match_tolerance_abs) as abs_amt
      from inv cross join public.inventory_settings s),
  links as (select purchase_order_id from public.invoice_purchase_orders where invoice_id = p_invoice_id),
  m as (select * from public.invoice_match where invoice_id = p_invoice_id)
  -- possible duplicates
  select 'dup:' || o.id, 'possible_duplicate',
         left('Looks like invoice ' || coalesce(o.invoice_number, '(no number)') ||
              coalesce(' dated ' || to_char(o.invoice_date, 'Mon DD, YYYY'), '') || ' (' ||
              concat_ws(', ',
                case when o.invoice_number_norm = inv.invoice_number_norm then 'same number' end,
                case when o.invoice_date = inv.invoice_date and o.total = inv.total then 'same date and total' end,
                case when exists (select 1 from public.invoice_files a join public.invoice_files b on b.sha256 = a.sha256
                                   where a.invoice_id = inv.id and b.invoice_id = o.id and a.sha256 is not null) then 'same file' end) || ').', 500),
         null::uuid, null::uuid, o.id
    from inv join public.invoices o on o.id <> inv.id and o.voided_at is null and o.status <> 'failed'
     and o.vendor_id is not distinct from inv.vendor_id
     and ((inv.invoice_number_norm is not null and o.invoice_number_norm = inv.invoice_number_norm)
       or (inv.invoice_date is not null and inv.total is not null and o.invoice_date = inv.invoice_date and o.total = inv.total)
       or exists (select 1 from public.invoice_files a join public.invoice_files b on b.sha256 = a.sha256
                   where a.invoice_id = inv.id and b.invoice_id = o.id and a.sha256 is not null))
  union all
  select 'no_po', 'no_po', 'This invoice isn''t linked to a purchase order.', null, null, null
   where not exists (select 1 from links)
  union all
  select 'unmatched:' || il.id, 'unmatched_line',
         left(coalesce(nullif(il.description, ''), 'A product line') ||
              case when il.product_id is null then ' isn''t matched to an item.' else ' isn''t matched to a line on the linked order.' end, 500),
         il.id, null, null
    from public.invoice_lines il
   where il.invoice_id = p_invoice_id and il.line_type = 'product'
     and (il.product_id is null or (il.purchase_order_line_id is null and exists (select 1 from links)))
  union all
  select 'sub:' || il.id, 'substitute',
         left(coalesce(nullif(il.description, ''), 'A line') || ' was billed in place of ' ||
              trim(concat_ws(' ', pol.brand, pol.product_name)) || '.', 500),
         il.id, pol.id, null
    from public.invoice_lines il join public.purchase_order_lines pol on pol.id = il.purchase_order_line_id
   where il.invoice_id = p_invoice_id and il.product_id is not null and il.product_id <> pol.product_id
  union all
  select 'price:' || il.id, 'price_variance',
         left(coalesce(nullif(il.description, ''), 'A line') || ' billed at $' || to_char(il.unit_price, 'FM999999990.00') ||
              ' per ' || coalesce(il.unit_name, 'unit') || '; expected $' ||
              to_char(r.ref * il.unit_factor, 'FM999999990.00') ||
              case when m.receipt_cost_per_base is not null then ' (received price).' else ' (order price).' end, 500),
         il.id, il.purchase_order_line_id, null
    from public.invoice_lines il
    join m on m.po_line_id = il.purchase_order_line_id
    cross join tol
    cross join lateral (select coalesce(m.receipt_cost_per_base, m.po_cost_per_base) as ref) r
   where il.invoice_id = p_invoice_id and il.line_type = 'product' and il.unit_price is not null and il.unit_factor is not null
     and r.ref is not null
     and abs(il.unit_price - r.ref * il.unit_factor) > greatest(r.ref * il.unit_factor * tol.pct / 100, tol.abs_amt)
  union all
  select 'over:' || m.po_line_id,
         case when m.damaged_base > 0 then 'damaged_billed' else 'over_billed' end,
         left(m.product_label || ': billed ' || public._format_base_qty(m.product_id, m.invoiced_base) ||
              ', received ' || public._format_base_qty(m.product_id, m.received_base) ||
              case when m.damaged_base > 0 then ' (' || public._format_base_qty(m.product_id, m.damaged_base) || ' damaged)' else '' end ||
              ', across all invoices for this order.', 500),
         null, m.po_line_id, null
    from m where m.invoiced_base_this > 0 and m.invoiced_base > m.received_base + 0.0001
  union all
  select 'notinv:' || m.po_line_id, 'not_invoiced',
         left(m.product_label || ': received ' || public._format_base_qty(m.product_id, m.received_base) ||
              ', invoiced ' || public._format_base_qty(m.product_id, m.invoiced_base) || ' on order #' || m.order_number || '.', 500),
         null, m.po_line_id, null
    from m
   where m.received_base > m.invoiced_base + 0.0001
     and exists (select 1 from m m2 where m2.purchase_order_id = m.purchase_order_id and m2.invoiced_base_this > 0)
     and not exists (select 1 from public.invoice_purchase_orders l2 join public.invoices i2 on i2.id = l2.invoice_id
                      where l2.purchase_order_id = m.purchase_order_id and i2.id <> p_invoice_id
                        and i2.voided_at is null and i2.status in ('uploading', 'extracting', 'needs_review', 'disputed'))
  union all
  select 'header', 'header_mismatch',
         'Lines, tax, deposits, and freight minus credits and discounts come to $' || to_char(h.expected, 'FM999999990.00') ||
         ', but the invoice total is $' || to_char(inv.total, 'FM999999990.00') || '.', null, null, null
    from inv cross join lateral (
      select coalesce(sum(il.extended_price) filter (where il.line_type in ('product', 'fee', 'other')), 0)
           + case when bool_or(il.line_type = 'tax') then coalesce(sum(il.extended_price) filter (where il.line_type = 'tax'), 0) else coalesce(inv.tax, 0) end
           + case when bool_or(il.line_type = 'deposit') then coalesce(sum(il.extended_price) filter (where il.line_type = 'deposit'), 0) else coalesce(inv.deposits, 0) end
           + coalesce(inv.freight, 0)
           - case when bool_or(il.line_type = 'credit') then abs(coalesce(sum(il.extended_price) filter (where il.line_type = 'credit'), 0)) else coalesce(inv.credits, 0) end
           - coalesce(inv.discounts, 0) as expected
        from public.invoice_lines il where il.invoice_id = inv.id) h
   where inv.total is not null and exists (select 1 from public.invoice_lines where invoice_id = inv.id)
     and abs(h.expected - inv.total) > 0.05
$_$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: invoices; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.invoices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    purchase_order_id uuid,
    vendor_id uuid NOT NULL,
    status text DEFAULT 'uploading'::text NOT NULL,
    invoice_number text,
    invoice_date date,
    subtotal numeric(12,2),
    tax numeric(12,2),
    deposits numeric(12,2),
    discounts numeric(12,2),
    total numeric(12,2),
    file_path text,
    file_name text,
    file_size integer,
    file_sha256 text,
    extraction jsonb,
    extraction_model text,
    extraction_error text,
    extracted_at timestamp with time zone,
    notes text,
    uploaded_by_email text NOT NULL,
    approved_at timestamp with time zone,
    approved_by_email text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    allocate_discounts boolean DEFAULT true NOT NULL,
    due_date date,
    freight numeric,
    credits numeric,
    payment_status text DEFAULT 'unpaid'::text NOT NULL,
    amount_paid numeric DEFAULT 0 NOT NULL,
    paid_on date,
    payment_reference text,
    match_tolerance_pct numeric,
    match_tolerance_abs numeric,
    disputed_at timestamp with time zone,
    disputed_by_email text,
    dispute_reason text,
    voided_at timestamp with time zone,
    voided_by_email text,
    void_reason text,
    no_po_note text,
    invoice_number_norm text GENERATED ALWAYS AS (NULLIF(regexp_replace(regexp_replace(lower(COALESCE(invoice_number, ''::text)), '[^a-z0-9]'::text, ''::text, 'g'::text), '^([a-z]*)0+([0-9])'::text, '\1\2'::text), ''::text)) STORED,
    CONSTRAINT invoices_file_name_check CHECK ((length(file_name) <= 200)),
    CONSTRAINT invoices_file_size_check CHECK (((file_size > 0) AND (file_size <= 20971520))),
    CONSTRAINT invoices_invoice_number_check CHECK (((invoice_number IS NULL) OR (length(invoice_number) <= 60))),
    CONSTRAINT invoices_notes_check CHECK (((notes IS NULL) OR (length(notes) <= 2000))),
    CONSTRAINT invoices_payment_status_check CHECK ((payment_status = ANY (ARRAY['unpaid'::text, 'scheduled'::text, 'partially_paid'::text, 'paid'::text, 'void'::text]))),
    CONSTRAINT invoices_status_check CHECK ((status = ANY (ARRAY['uploading'::text, 'extracting'::text, 'needs_review'::text, 'approved'::text, 'failed'::text, 'disputed'::text]))),
    CONSTRAINT invoices_v2_amounts_check CHECK ((((freight IS NULL) OR ((freight >= (0)::numeric) AND (freight <= (1000000)::numeric))) AND ((credits IS NULL) OR ((credits >= (0)::numeric) AND (credits <= (1000000)::numeric))) AND ((amount_paid >= (0)::numeric) AND (amount_paid <= (10000000)::numeric)) AND ((match_tolerance_pct IS NULL) OR ((match_tolerance_pct >= (0)::numeric) AND (match_tolerance_pct <= (100)::numeric))) AND ((match_tolerance_abs IS NULL) OR ((match_tolerance_abs >= (0)::numeric) AND (match_tolerance_abs <= (10000)::numeric))) AND (char_length(COALESCE(dispute_reason, ''::text)) <= 1000) AND (char_length(COALESCE(void_reason, ''::text)) <= 1000) AND (char_length(COALESCE(no_po_note, ''::text)) <= 1000) AND (char_length(COALESCE(payment_reference, ''::text)) <= 100)))
);


--
-- Name: _invoice_for_edit(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._invoice_for_edit(p_invoice_id uuid) RETURNS public.invoices
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v public.invoices%rowtype;
begin
  select * into v from public.invoices where id = p_invoice_id for update;
  if not found then raise exception 'Invoice not found.' using errcode = 'P0002'; end if;
  if v.voided_at is not null then raise exception 'This invoice was voided.' using errcode = 'P0001'; end if;
  if v.status = 'approved' then raise exception 'Reopen the invoice before changing it.' using errcode = 'P0001'; end if;
  return v;
end $$;


--
-- Name: _invoice_legacy_po_sync(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._invoice_legacy_po_sync() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if tg_op = 'UPDATE' and old.purchase_order_id is not null and new.purchase_order_id is distinct from old.purchase_order_id
     and (select count(*) from public.invoice_purchase_orders where invoice_id = new.id) <= 1 then
    delete from public.invoice_purchase_orders where invoice_id = new.id and purchase_order_id = old.purchase_order_id;
  end if;
  if new.purchase_order_id is not null then
    insert into public.invoice_purchase_orders (invoice_id, purchase_order_id, created_by_email)
    values (new.id, new.purchase_order_id, coalesce(auth.jwt()->>'email', new.uploaded_by_email))
    on conflict do nothing;
  end if;
  return null;
end $$;


--
-- Name: _invoice_line_base(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._invoice_line_base() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_bp public.products%rowtype;
begin
  if new.unit in ('case', 'each') then
    if new.product_id is null then
      new.unit_factor := null;
    else
      select * into v_bp from public.products where id = new.product_id;
      new.unit_factor := (case when new.unit = 'case' then greatest(coalesce(v_bp.units_per_case, 1), 1) else 1 end)
                         * public._legacy_each_factor(v_bp.id, v_bp.units_per_case);
    end if;
    new.unit_name := new.unit;
  elsif new.unit is null then
    new.unit_factor := null; new.unit_name := null;
  end if;
  new.qty_base := new.quantity * new.unit_factor;
  return new;
end $$;


--
-- Name: _invoice_line_po_check(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._invoice_line_po_check() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if new.purchase_order_line_id is not null and not exists (
       select 1 from public.purchase_order_lines pol
         join public.invoice_purchase_orders l on l.purchase_order_id = pol.purchase_order_id
        where pol.id = new.purchase_order_line_id and l.invoice_id = new.invoice_id) then
    raise exception 'That order line is on an order this invoice isn''t linked to.' using errcode = '23514';
  end if;
  return new;
end $$;


--
-- Name: _invoice_payment_rollup(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._invoice_payment_rollup(p_invoice_id uuid) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  update public.invoices i set
    amount_paid = greatest(0, coalesce(p.total_paid, 0)),
    paid_on = p.last_paid,
    payment_reference = p.last_ref,
    payment_status = case
      when i.voided_at is not null then 'void'
      when coalesce(p.total_paid, 0) > 0 and i.total is not null and p.total_paid >= i.total - 0.005 then 'paid'
      when coalesce(p.total_paid, 0) > 0 then 'partially_paid'
      when i.payment_status = 'scheduled' then 'scheduled'
      else 'unpaid' end,
    updated_at = now()
  from (select sum(amount) as total_paid, max(paid_on) as last_paid,
               (select reference from public.invoice_payments where invoice_id = p_invoice_id order by paid_on desc, created_at desc limit 1) as last_ref
          from public.invoice_payments where invoice_id = p_invoice_id) p
  where i.id = p_invoice_id;
$$;


--
-- Name: _invoice_po_link_sync(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._invoice_po_link_sync() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if tg_op = 'INSERT' then
    update public.invoices set purchase_order_id = new.purchase_order_id
     where id = new.invoice_id and purchase_order_id is null;
    return new;
  end if;
  update public.invoices i set purchase_order_id = (
      select l.purchase_order_id from public.invoice_purchase_orders l
       where l.invoice_id = old.invoice_id order by l.created_at, l.id limit 1)
   where i.id = old.invoice_id and i.purchase_order_id = old.purchase_order_id;
  update public.invoice_lines il set purchase_order_line_id = null
    from public.purchase_order_lines pol
   where il.invoice_id = old.invoice_id and pol.id = il.purchase_order_line_id
     and pol.purchase_order_id = old.purchase_order_id;
  return old;
end $$;


--
-- Name: _legacy_each_factor(uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._legacy_each_factor(p_product_id uuid, p_units_per_case integer) RETURNS numeric
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  select coalesce((
    select case when bp.base_unit = 'each' then 1::numeric else coalesce(
      (select iu.factor / nullif(p_units_per_case, 0) from public.item_units iu
        where iu.product_id = bp.id and iu.is_purchase_unit order by iu.factor desc limit 1),
      (select iu.factor from public.item_units iu
        where iu.product_id = bp.id and iu.is_count_unit order by iu.factor limit 1),
      1::numeric) end
    from public.products bp where bp.id = p_product_id), 1::numeric)
$$;


--
-- Name: _po_maybe_close(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._po_maybe_close(p_po_id uuid, p_email text) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  update public.purchase_orders po set status = 'closed', closed_at = now(), closed_by_email = p_email
   where po.id = p_po_id and po.status = 'ordered'
     and not exists (select 1 from public.po_line_status s where s.purchase_order_id = p_po_id and s.outstanding_base > 0);
$$;


--
-- Name: _po_set_draft_line(uuid, uuid, numeric, uuid, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._po_set_draft_line(p_po_id uuid, p_product_id uuid, p_units numeric, p_unit_id uuid, p_manual boolean) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_po public.purchase_orders%rowtype; v_bp public.products%rowtype; v_factor numeric := 1; v_unit text; v_vendor text; v_par integer; v_loc_status text;
begin
  select * into v_po from public.purchase_orders where id = p_po_id;
  if p_units is null or p_units < 0 or p_units > 100000 then
    raise exception 'Enter a quantity between 0 and 100,000.' using errcode = '22023';
  end if;
  if p_units = 0 then
    delete from public.purchase_order_lines where purchase_order_id = p_po_id and product_id = p_product_id;
    return;
  end if;
  select * into v_bp from public.products where id = p_product_id;
  if not found then raise exception 'Item not found.' using errcode = 'P0002'; end if;
  
  select bpl.par_level, bpl.status into v_par, v_loc_status from public.product_locations bpl
   where bpl.product_id = p_product_id and bpl.location_id = v_po.location_id and bpl.is_stocked;
  if not found then raise exception '% isn''t stocked at this location.', v_bp.name using errcode = 'P0001'; end if;
  if v_loc_status <> 'carry' then raise exception '% is discontinued at this location.', v_bp.name using errcode = 'P0001'; end if;
  v_unit := v_bp.base_unit;
  if p_unit_id is not null then
    select iu.factor, iu.name into v_factor, v_unit from public.item_units iu where iu.id = p_unit_id and iu.product_id = p_product_id;
    if not found then raise exception 'That unit doesn''t belong to %.', v_bp.name using errcode = '22023'; end if;
  end if;
  select name into v_vendor from public.vendors where id = v_po.vendor_id;
  insert into public.purchase_order_lines (purchase_order_id, product_id, sku, brand, product_name, container_size, units_per_case,
         vendor, vendor_id, category, par_level, ordered_qty_base, unit_factor, purchase_unit_name, est_unit_cost, is_added_manually, sort_order)
  values (p_po_id, p_product_id, v_bp.sku, v_bp.brand, v_bp.name, v_bp.container_size, v_bp.units_per_case,
          coalesce(v_vendor, v_bp.vendor), v_po.vendor_id, v_bp.category, coalesce(v_par, 0), p_units * v_factor, v_factor, v_unit,
          round(public._est_cost_per_base(p_product_id, v_po.vendor_id) * v_factor, 4), p_manual, coalesce(v_bp.sort_order, 0))
  on conflict (purchase_order_id, product_id) do update
     set ordered_qty_base = excluded.ordered_qty_base, unit_factor = excluded.unit_factor,
         purchase_unit_name = excluded.purchase_unit_name, est_unit_cost = excluded.est_unit_cost;
end $$;


--
-- Name: _refresh_invoice_flags(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._refresh_invoice_flags(p_invoice_id uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_open integer;
begin
  -- Saving rewrites every line with a new id. Carry a resolved line check over to
  -- the rewritten line when it raises the same check with the same wording.
  with cand as (
    select c.fingerprint, c.kind, c.detail, c.invoice_line_id, c.purchase_order_line_id,
           row_number() over (partition by c.kind, c.detail order by c.fingerprint) as rn
      from public._invoice_flag_candidates(p_invoice_id) c
     where c.invoice_line_id is not null
       and not exists (select 1 from public.invoice_flags f
                        where f.invoice_id = p_invoice_id and f.fingerprint = c.fingerprint)),
  orphan as (
    select f.id, f.kind, f.detail,
           row_number() over (partition by f.kind, f.detail order by f.resolved_at, f.id) as rn
      from public.invoice_flags f
     where f.invoice_id = p_invoice_id and f.status <> 'open' and f.invoice_line_id is null
       and f.fingerprint ~ '^(unmatched|sub|price):')
  update public.invoice_flags f
     set fingerprint = c.fingerprint, invoice_line_id = c.invoice_line_id,
         purchase_order_line_id = c.purchase_order_line_id
    from orphan o join cand c on c.kind = o.kind and c.detail = o.detail and c.rn = o.rn
   where f.id = o.id;

  insert into public.invoice_flags (invoice_id, fingerprint, kind, detail, invoice_line_id, purchase_order_line_id, other_invoice_id)
  select p_invoice_id, c.fingerprint, c.kind, c.detail, c.invoice_line_id, c.purchase_order_line_id, c.other_invoice_id
    from public._invoice_flag_candidates(p_invoice_id) c
  on conflict (invoice_id, fingerprint) do update
     set kind = excluded.kind, detail = excluded.detail, invoice_line_id = excluded.invoice_line_id,
         purchase_order_line_id = excluded.purchase_order_line_id, other_invoice_id = excluded.other_invoice_id;

  delete from public.invoice_flags f
   where f.invoice_id = p_invoice_id and f.status = 'open'
     and not exists (select 1 from public._invoice_flag_candidates(p_invoice_id) c where c.fingerprint = f.fingerprint);

  -- Line checks whose line was removed and not carried over.
  delete from public.invoice_flags f
   where f.invoice_id = p_invoice_id and f.invoice_line_id is null
     and f.fingerprint ~ '^(unmatched|sub|price):';

  select count(*) into v_open from public.invoice_flags where invoice_id = p_invoice_id and status = 'open';
  return v_open;
end $$;


--
-- Name: _routine_run_not_skipped(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._routine_run_not_skipped() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  if new.skipped_at is not null and (
       (new.completed_at is not null and old.completed_at is null) or
       (new.count_id is not null and old.count_id is distinct from new.count_id)) then
    raise exception 'This checklist was deleted.' using errcode='P0001';
  end if;
  return new;
end $$;


--
-- Name: _site_balance(uuid, smallint, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._site_balance(p_product uuid, p_location smallint, p_area uuid, p_condition text) RETURNS numeric
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select coalesce(sum(qty_base),0) from public.stock_movements
   where product_id=p_product and location_id=p_location and condition=p_condition
     and (p_area is null or area_id is not distinct from p_area)
$$;


--
-- Name: _stock_actor(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._stock_actor() RETURNS TABLE(uid uuid, email text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select auth.uid(), coalesce(auth.jwt()->>'email', 'unknown')
$$;


--
-- Name: _unit_plural(text, numeric); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._unit_plural(p_name text, p_qty numeric) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $_$
  select case when p_qty = 1 or lower(p_name) in ('each', 'ml', 'l', 'lb', 'oz', 'g', 'kg', 'gal') then p_name
              when p_name ~* '(s|x|ch|sh)$' then p_name || 'es'
              else p_name || 's' end
$_$;


--
-- Name: _validate_payment_fields(numeric, date, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._validate_payment_fields(p_amount numeric, p_paid_on date, p_method text, p_reference text, p_notes text) RETURNS void
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO ''
    AS $$
begin
  if p_amount is null or p_amount = 0 or p_amount < -1000000 or p_amount > 1000000 then
    raise exception 'Enter a payment amount (negative for a refund).' using errcode = '22023';
  end if;
  if p_paid_on is null or p_paid_on < date '2000-01-01' then
    raise exception 'Enter a valid payment date.' using errcode = '22023';
  end if;
  if p_method is null or p_method not in ('check', 'ach', 'card', 'cash', 'credit', 'other') then
    raise exception 'Choose a payment method.' using errcode = '22023';
  end if;
  if char_length(coalesce(p_reference, '')) > 100 or char_length(coalesce(p_notes, '')) > 500 then
    raise exception 'Keep the reference under 100 and notes under 500 characters.' using errcode = '22023';
  end if;
end $$;


--
-- Name: add_purchase_order_line(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.add_purchase_order_line(p_po_id uuid, p_product_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_po public.purchase_orders%rowtype;
  v_on_hand integer;
begin
  perform public.assert_permission('orders.manage');
  select * into v_po from public.purchase_orders where id = p_po_id for update;
  if not found then
    raise exception 'Order not found.' using errcode = 'P0002';
  end if;
  if v_po.status <> 'open' then
    raise exception 'Items can only be added while the order is open.' using errcode = 'P0001';
  end if;

  select cl.on_hand into v_on_hand
    from public.inventory_count_lines cl
   where cl.count_id = v_po.inventory_count_id and cl.product_id = p_product_id;

  insert into public.purchase_order_lines (
    purchase_order_id, product_id, sku, brand, product_name, container_size, units_per_case,
    vendor, category, par_level, on_hand, on_order, suggested_qty, suggested_cases,
    is_added_manually, sort_order
  )
  select v_po.id, p.id, p.sku, p.brand, p.name, p.container_size, p.units_per_case,
         p.vendor, p.category, coalesce(pl.par_level, 0), coalesce(v_on_hand, 0), 0, 0, 0,
         true, 100000
    from public.products p
    left join public.product_locations pl
      on pl.product_id = p.id and pl.location_id = v_po.location_id
   where p.id = p_product_id
  on conflict (purchase_order_id, product_id) do nothing;
end;
$$;


--
-- Name: approve_invoice(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.approve_invoice(p_invoice_id uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_inv public.invoices%rowtype;
  v_email text := coalesce(auth.jwt() ->> 'email', '');
  v_line record;
  v_discount numeric := 0;
  v_base numeric := 0;
  v_amount numeric;
  v_alloc numeric;
  v_net numeric;
  v_k numeric;
begin
  perform public.assert_permission('orders.manage');
  select * into v_inv from public.invoices where id = p_invoice_id for update;
  if not found then raise exception 'Invoice not found.'; end if;
  if v_inv.status <> 'needs_review' then raise exception 'Only invoices waiting for review can be approved.'; end if;
  if v_inv.invoice_date is null then raise exception 'Enter the invoice date before approving.'; end if;
  if v_inv.invoice_number is null then raise exception 'Enter the invoice number before approving.'; end if;
  if coalesce(v_inv.discounts, 0) < 0 then raise exception 'Enter the invoice discount as a positive amount.'; end if;
  if exists (select 1 from public.invoice_lines where invoice_id = p_invoice_id and line_type = 'product'
             and (product_id is null or unit is null or unit_price is null)) then
    raise exception 'Every product line needs a matched product, unit, and unit price. Mark lines you do not track as Other.';
  end if;
  if exists (select 1 from public.invoice_lines where invoice_id = p_invoice_id and line_type = 'product'
             and unit = 'unit' and coalesce(unit_factor, 0) <= 0) then
    raise exception 'Every line priced in a custom unit needs its size.';
  end if;
  if exists (select 1 from public.invoices where id <> p_invoice_id and vendor_id = v_inv.vendor_id
             and status = 'approved' and upper(invoice_number) = upper(v_inv.invoice_number)) then
    raise exception 'Invoice % from this vendor was already approved.', v_inv.invoice_number;
  end if;

  if v_inv.allocate_discounts and coalesce(v_inv.discounts, 0) > 0 then
    v_discount := v_inv.discounts;
    if exists (select 1 from public.invoice_lines where invoice_id = p_invoice_id and line_type = 'product'
               and coalesce(quantity, 0) <= 0) then
      raise exception 'To spread the invoice discount, every product line needs a quantity.';
    end if;
    select coalesce(sum(greatest(coalesce(extended_price, quantity * unit_price), 0)), 0) into v_base
    from public.invoice_lines where invoice_id = p_invoice_id and line_type = 'product';
    if v_base <= 0 then
      raise exception 'There are no product line totals to spread the invoice discount across.';
    end if;
    if v_discount > v_base then
      raise exception 'The invoice discount is larger than the product lines it would be spread across.';
    end if;
  end if;

  for v_line in
    select l.*, p.units_per_case
    from public.invoice_lines l join public.products p on p.id = l.product_id
    where l.invoice_id = p_invoice_id and l.line_type = 'product'
  loop
    v_alloc := 0;
    if v_discount > 0 then
      v_amount := greatest(coalesce(v_line.extended_price, v_line.quantity * v_line.unit_price), 0);
      v_alloc := round(v_discount * v_amount / v_base / v_line.quantity, 4);
    end if;
    v_net := v_line.unit_price - v_alloc;

    -- Price history only stores case/each, so a custom unit is recorded as its equivalent in eaches.
    v_k := 1;
    if v_line.unit = 'unit' then
      v_k := v_line.unit_factor / nullif(public._legacy_each_factor(v_line.product_id, greatest(v_line.units_per_case, 1)), 0);
      if v_k is null or v_k <= 0 then raise exception 'Could not convert the custom unit on line % to eaches.', v_line.line_no; end if;
    end if;

    insert into public.product_price_history
      (product_id, vendor_id, invoice_id, invoice_line_id, invoice_date, vendor_item_code, unit, quantity,
       list_unit_price, unit_discount, unit_price, allocated_discount, net_unit_price, units_per_case, cost_per_each)
    values
      (v_line.product_id, v_inv.vendor_id, p_invoice_id, v_line.id, v_inv.invoice_date, v_line.vendor_item_code,
       case when v_line.unit = 'unit' then 'each' else v_line.unit end,
       v_line.quantity * v_k,
       round(v_line.list_unit_price / v_k, 4),
       round(coalesce(v_line.unit_discount, 0) / v_k, 4),
       round(v_line.unit_price / v_k, 4),
       round(v_alloc / v_k, 4),
       round(v_net / v_k, 4),
       greatest(v_line.units_per_case, 1),
       case when v_line.unit = 'case' then round(v_net / greatest(v_line.units_per_case, 1), 4) else round(v_net / v_k, 4) end);

    insert into public.vendor_products (product_id, vendor_id) values (v_line.product_id, v_inv.vendor_id)
    on conflict (product_id, vendor_id) do nothing;
    if v_line.vendor_item_code is not null and not exists (
      select 1 from public.vendor_products where vendor_id = v_inv.vendor_id
        and upper(vendor_item_code) = upper(v_line.vendor_item_code)) then
      update public.vendor_products set vendor_item_code = v_line.vendor_item_code, updated_at = now()
      where product_id = v_line.product_id and vendor_id = v_inv.vendor_id and vendor_item_code is null;
    end if;
  end loop;

  update public.invoices set status = 'approved', approved_at = now(), approved_by_email = v_email, updated_at = now()
  where id = p_invoice_id;
  return p_invoice_id;
end;
$$;


--
-- Name: approve_invoice_v2(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.approve_invoice_v2(p_invoice_id uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v public.invoices%rowtype; v_open integer;
begin
  perform public.assert_permission('orders.manage');
  v := public._invoice_for_edit(p_invoice_id);
  if v.status = 'disputed' then raise exception 'Resolve the dispute before approving.' using errcode = 'P0001'; end if;
  v_open := public._refresh_invoice_flags(p_invoice_id);
  if exists (select 1 from public.invoice_flags where invoice_id = p_invoice_id and status = 'open' and kind = 'possible_duplicate') then
    raise exception 'Confirm this isn''t a duplicate before approving.' using errcode = 'P0001';
  end if;
  if v_open > 0 then
    raise exception '% open flag(s) need a resolution note before approval.', v_open using errcode = 'P0001';
  end if;
  return public.approve_invoice(p_invoice_id);
end $$;


--
-- Name: assert_permission(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.assert_permission(p_permission text) RETURNS void
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if not public.has_permission(p_permission) then
    raise exception 'You do not have permission to do that.' using errcode = '42501';
  end if;
end $$;


--
-- Name: assign_routine_run(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.assign_routine_run(p_run_id uuid, p_user_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v public.routine_runs;
begin
  perform public.assert_permission('inventory.manage');
  select * into v from public.routine_runs where id = p_run_id for update;
  if not found then raise exception 'That checklist no longer exists.' using errcode = 'P0002'; end if;
  if v.completed_at is not null or v.skipped_at is not null then
    raise exception 'That checklist is already closed.' using errcode = '22023';
  end if;
  if p_user_id is not null and not public.is_assignable_staff(p_user_id) then
    raise exception 'That person can''t be assigned inventory.' using errcode = '22023';
  end if;
  update public.routine_runs set assignee_id = p_user_id where id = p_run_id;
end $$;


--
-- Name: assignable_staff(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.assignable_staff() RETURNS TABLE(user_id uuid, display_name text, email text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if not public.can_view_inventory() then
    raise exception 'You do not have permission to do that.' using errcode = '42501';
  end if;
  return query
    select a.user_id, a.display_name, a.email from public.admin_users a
     where public.is_assignable_staff(a.user_id)
     order by coalesce(nullif(trim(a.display_name), ''), a.email);
end $$;


--
-- Name: audit_row_change(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.audit_row_change() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_old jsonb;
  v_new jsonb;
  v_changed text[];
  v_record text;
  v_actor uuid := auth.uid();
begin
  if tg_op in ('UPDATE', 'DELETE') then v_old := to_jsonb(old); end if;
  if tg_op in ('INSERT', 'UPDATE') then v_new := to_jsonb(new); end if;

  select string_agg(coalesce(v_new, v_old) ->> k, ':')
    into v_record
    from unnest(string_to_array(coalesce(tg_argv[0], 'id'), ',')) k;

  if tg_op = 'UPDATE' then
    select array_agg(k order by k) into v_changed
      from jsonb_object_keys(v_new) k
     where k <> 'updated_at' and (v_new -> k) is distinct from (v_old -> k);
    if v_changed is null then return null; end if;
    select jsonb_object_agg(k, v_old -> k), jsonb_object_agg(k, v_new -> k)
      into v_old, v_new
      from unnest(v_changed) k;
  end if;

  insert into public.audit_log (actor_id, actor_email, actor_name, table_name, record_id, action,
                                old_values, new_values, changed_fields)
  values (v_actor, auth.jwt() ->> 'email',
          (select display_name from public.admin_users where user_id = v_actor),
          tg_table_name, v_record, lower(tg_op), v_old, v_new, v_changed);
  return null;
end $$;


--
-- Name: bulk_update_products(uuid[], uuid[], uuid[], jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.bulk_update_products(p_product_ids uuid[], p_add_area_ids uuid[] DEFAULT '{}'::uuid[], p_remove_area_ids uuid[] DEFAULT '{}'::uuid[], p_locations jsonb DEFAULT '[]'::jsonb) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_ids uuid[]; v_add uuid[] := coalesce(p_add_area_ids, '{}'); v_remove uuid[] := coalesce(p_remove_area_ids, '{}');
        v_loc jsonb; v_lid smallint; v_par integer; v_stocked boolean; v_status text; v_n int;
begin
  perform public.assert_permission('inventory.manage');
  v_ids := array(select distinct x from unnest(coalesce(p_product_ids, '{}')) x);
  v_n := cardinality(v_ids);
  if v_n = 0 then raise exception 'Select at least one product.' using errcode = '22023'; end if;
  if v_n > 2000 then raise exception 'Select 2,000 products or fewer.' using errcode = '22023'; end if;
  if (select count(*) from public.products where id = any(v_ids)) <> v_n then
    raise exception 'Some selected products no longer exist. Refresh and try again.' using errcode = 'P0002'; end if;
  if v_add && v_remove then
    raise exception 'A storage area can''t be both added and removed.' using errcode = '22023'; end if;
  if exists (select 1 from unnest(v_add || v_remove) a where not exists (select 1 from public.storage_areas s where s.id = a)) then
    raise exception 'One of those storage areas no longer exists.' using errcode = 'P0002'; end if;
  if jsonb_typeof(coalesce(p_locations, '[]')) <> 'array' then raise exception 'Invalid location changes.' using errcode = '22023'; end if;

  insert into public.item_storage_areas (product_id, area_id, shelf_order)
  select pr.id, a.id, coalesce(mx.m, 0) + row_number() over (partition by a.id order by pr.sort_order, pr.brand, pr.name)
    from public.products pr
    cross join unnest(v_add) a(id)
    left join lateral (select max(x.shelf_order) m from public.item_storage_areas x where x.area_id = a.id) mx on true
   where pr.id = any(v_ids)
     and not exists (select 1 from public.item_storage_areas x where x.product_id = pr.id and x.area_id = a.id);

  delete from public.item_storage_areas where product_id = any(v_ids) and area_id = any(v_remove);

  for v_loc in select * from jsonb_array_elements(coalesce(p_locations, '[]')) loop
    v_lid := (v_loc->>'location_id')::smallint;
    perform 1 from public.locations where id = v_lid;
    if not found then raise exception 'That location no longer exists.' using errcode = 'P0002'; end if;
    v_par := (v_loc->>'par_level')::integer;
    v_stocked := (v_loc->>'is_stocked')::boolean;
    v_status := v_loc->>'status';
    if v_par is not null and (v_par < 0 or v_par > 100000) then
      raise exception 'Par must be between 0 and 100,000.' using errcode = '22023'; end if;
    if v_status is not null and v_status not in ('carry', 'discontinue') then
      raise exception 'Unknown status.' using errcode = '22023'; end if;
    continue when v_par is null and v_stocked is null and v_status is null;

    -- A product with no row at a location isn't stocked there; new rows stay unstocked unless asked.
    insert into public.product_locations as pl (product_id, location_id, is_stocked, par_level, status)
    select x, v_lid, coalesce(v_stocked, false), coalesce(v_par, 0), coalesce(v_status, 'carry') from unnest(v_ids) x
    on conflict (product_id, location_id) do update
       set is_stocked = coalesce(v_stocked, pl.is_stocked),
           par_level = coalesce(v_par, pl.par_level),
           status = coalesce(v_status, pl.status)
     where (pl.is_stocked, pl.par_level, pl.status)
           is distinct from (coalesce(v_stocked, pl.is_stocked), coalesce(v_par, pl.par_level), coalesce(v_status, pl.status));
  end loop;
  return v_n;
end $$;


--
-- Name: can_view_inventory(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.can_view_inventory() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select public.has_permission('inventory.count') or public.has_permission('inventory.manage')
      or public.has_permission('orders.manage');
$$;


--
-- Name: cancel_order(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cancel_order(p_po_id uuid, p_reason text DEFAULT NULL::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_po public.purchase_orders%rowtype; v_reason text := nullif(trim(coalesce(p_reason, '')), ''); v_email text;
begin
  perform public.assert_permission('orders.manage');
  select * into v_po from public.purchase_orders where id = p_po_id for update;
  if not found then raise exception 'Order not found.' using errcode = 'P0002'; end if;
  if v_po.status = 'canceled' then return; end if;
  if v_po.order_version <> 2 then raise exception 'Use the order sheet for this order.' using errcode = 'P0001'; end if;
  if v_po.status not in ('open', 'ordered') then raise exception 'Received orders can''t be canceled.' using errcode = 'P0001'; end if;
  if exists (select 1 from public.po_receipts where purchase_order_id = p_po_id) then
    raise exception 'Items were already received on this order. Close the remaining lines short instead.' using errcode = 'P0001';
  end if;
  if v_po.status = 'ordered' and v_reason is null then
    raise exception 'Give a reason for canceling a placed order.' using errcode = '22023';
  end if;
  if char_length(v_reason) > 300 then raise exception 'Keep the reason under 300 characters.' using errcode = '22023'; end if;
  select email into v_email from public._stock_actor();
  update public.purchase_orders set status = 'canceled', canceled_at = now(), canceled_by_email = v_email, cancel_reason = v_reason
   where id = p_po_id;
end $$;


--
-- Name: change_stock_condition(uuid, smallint, uuid, text, text, numeric, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.change_stock_condition(p_product_id uuid, p_location_id smallint, p_area_id uuid, p_from text, p_to text, p_qty numeric, p_reason text, p_notes text DEFAULT NULL::text, p_idempotency_key text DEFAULT NULL::text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_group uuid; v_actor record; v_avail numeric;
begin
  perform public.assert_permission('inventory.adjust');
  if p_from = p_to then raise exception 'Choose a different condition.' using errcode='22023'; end if;
  if p_from not in ('usable','damaged','expired','quarantined','retired') or p_to not in ('usable','damaged','expired','quarantined','retired') then
    raise exception 'Unknown condition.' using errcode='22023'; end if;
  if p_qty is null or p_qty <= 0 or p_qty > 10000000 then raise exception 'Enter a positive quantity.' using errcode='22023'; end if;
  if coalesce(trim(p_reason),'') = '' then raise exception 'Enter a reason.' using errcode='22023'; end if;

  if p_idempotency_key is not null then
    select group_id into v_group from public.stock_movements where idempotency_key=p_idempotency_key||':out';
    if found then return v_group; end if;
  end if;

  v_avail := public._site_balance(p_product_id, p_location_id, null, p_from);
  if p_qty > v_avail then
    raise exception 'Only % in that condition at this location.', trim(to_char(v_avail,'FM999999990.###')) using errcode='22023';
  end if;

  select * into v_actor from public._stock_actor();
  v_group := gen_random_uuid();
  insert into public.stock_movements (group_id, product_id, location_id, area_id, condition, qty_base, movement_type, reason, notes, occurred_at, user_id, user_email, idempotency_key)
  values (v_group, p_product_id, p_location_id, p_area_id, p_from, -p_qty, 'condition_out', trim(p_reason), nullif(trim(p_notes),''), now(), v_actor.uid, v_actor.email, p_idempotency_key||':out'),
         (v_group, p_product_id, p_location_id, p_area_id, p_to, p_qty, 'condition_in', trim(p_reason), nullif(trim(p_notes),''), now(), v_actor.uid, v_actor.email, p_idempotency_key||':in');
  return v_group;
end $$;


--
-- Name: clear_vendor_ordering_credentials(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.clear_vendor_ordering_credentials(p_vendor_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_secret_id uuid;
begin
  perform public.assert_permission('inventory.manage');
  delete from public.vendor_ordering_credentials where vendor_id = p_vendor_id returning secret_id into v_secret_id;
  if v_secret_id is not null then
    delete from vault.secrets where id = v_secret_id;
    insert into public.vendor_credential_events (vendor_id, action, actor)
      values (p_vendor_id, 'clear', auth.jwt() ->> 'email');
  end if;
end $$;


--
-- Name: close_line_short(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.close_line_short(p_line_id uuid, p_reason text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_po public.purchase_orders%rowtype; v_out numeric; v_email text; v_reason text := nullif(trim(coalesce(p_reason, '')), '');
begin
  perform public.assert_permission('orders.manage');
  select po.* into v_po from public.purchase_orders po
    join public.purchase_order_lines pol on pol.purchase_order_id = po.id
   where pol.id = p_line_id for update of po;
  if not found then raise exception 'Order line not found.' using errcode = 'P0002'; end if;
  if v_po.order_version <> 2 or v_po.status <> 'ordered' then
    raise exception 'Only lines on a placed order can be closed short.' using errcode = 'P0001';
  end if;
  if v_reason is null or char_length(v_reason) > 300 then
    raise exception 'Give a reason (up to 300 characters).' using errcode = '22023';
  end if;
  select outstanding_base into v_out from public.po_line_status where line_id = p_line_id;
  if coalesce(v_out, 0) <= 0 then raise exception 'Nothing is outstanding on this line.' using errcode = 'P0001'; end if;
  select email into v_email from public._stock_actor();
  update public.purchase_order_lines set closed_short_qty_base = closed_short_qty_base + v_out, closed_short_reason = v_reason
   where id = p_line_id;
  perform public._po_maybe_close(v_po.id, v_email);
end $$;


--
-- Name: close_purchase_order(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.close_purchase_order(p_po_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_status text;
  v_pending integer;
begin
  perform public.assert_permission('orders.manage');
  select status into v_status from public.purchase_orders where id = p_po_id for update;
  if v_status is null then
    raise exception 'Order not found.' using errcode = 'P0002';
  end if;
  if v_status = 'open' then
    raise exception 'Mark ordering complete before closing this order.' using errcode = 'P0001';
  end if;
  if v_status = 'closed' then
    raise exception 'This order is already closed.' using errcode = 'P0001';
  end if;
  select count(*) into v_pending
    from public.purchase_order_lines
   where purchase_order_id = p_po_id and ordered_qty > 0 and received_at is null;
  if v_pending > 0 then
    raise exception '% ordered item(s) have not been received yet.', v_pending using errcode = 'P0001';
  end if;
  update public.purchase_orders
     set status = 'closed', closed_at = now(), closed_by_email = auth.jwt() ->> 'email'
   where id = p_po_id;
end;
$$;


--
-- Name: complete_purchase_order_ordering(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.complete_purchase_order_ordering(p_po_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_status text;
  v_missing integer;
  v_no_reason integer;
begin
  perform public.assert_permission('orders.manage');
  select status into v_status from public.purchase_orders where id = p_po_id for update;
  if v_status is null then
    raise exception 'Order not found.' using errcode = 'P0002';
  end if;
  if v_status <> 'open' then
    raise exception 'Ordering is already complete for this order.' using errcode = 'P0001';
  end if;
  select count(*) filter (where ordered_qty is null),
         count(*) filter (where ordered_qty = 0 and not_ordered_reason is null)
    into v_missing, v_no_reason
    from public.purchase_order_lines where purchase_order_id = p_po_id;
  if v_missing > 0 then
    raise exception '% item(s) have no ordered quantity. Enter 0 with a reason for items not ordered.', v_missing
      using errcode = 'P0001';
  end if;
  if v_no_reason > 0 then
    raise exception '% item(s) entered as 0 need a reason they were not ordered.', v_no_reason
      using errcode = 'P0001';
  end if;
  update public.purchase_orders
     set status = 'ordered',
         ordering_completed_at = now(),
         ordering_completed_by_email = auth.jwt() ->> 'email'
   where id = p_po_id;
end;
$$;


--
-- Name: confirm_not_duplicate(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.confirm_not_duplicate(p_flag_id uuid, p_reason text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_flag public.invoice_flags%rowtype; v_note text := nullif(trim(coalesce(p_reason, '')), ''); v_email text;
begin
  perform public.assert_permission('orders.manage');
  select * into v_flag from public.invoice_flags where id = p_flag_id for update;
  if not found or v_flag.kind <> 'possible_duplicate' then raise exception 'Duplicate warning not found.' using errcode = 'P0002'; end if;
  perform public._invoice_for_edit(v_flag.invoice_id);
  if v_note is null or char_length(v_note) < 3 or char_length(v_note) > 1000 then
    raise exception 'Say why this isn''t a duplicate (3 to 1,000 characters).' using errcode = '22023';
  end if;
  select email into v_email from public._stock_actor();
  update public.invoice_flags set status = 'confirmed', resolution_note = v_note, resolved_by_email = v_email, resolved_at = now()
   where id = p_flag_id;
end $$;


--
-- Name: count_review(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.count_review(p_count_id uuid) RETURNS TABLE(product_id uuid, lines_total integer, lines_counted integer, counted numeric, expected numeric, variance numeric, flagged boolean)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  with pp as (
    select cl.product_id, count(*)::int n, count(cl.qty_base)::int k
      from public.inventory_count_lines cl where cl.count_id = p_count_id group by 1),
  t as (select x.product_id, sum(x.target) c, sum(x.balance) e from public._count_targets(p_count_id) x group by 1)
  select pp.product_id, pp.n, pp.k,
         case when pp.k > 0 then t.c end,
         case when pp.k > 0 then t.e end,
         case when pp.k > 0 then t.c - t.e end,
         coalesce(pp.k > 0 and abs(t.c - t.e) > greatest(abs(t.e) * 0.2, coalesce(u.factor, 1)), false)
    from pp
    left join t on t.product_id = pp.product_id
    join public.products p on p.id = pp.product_id
    left join public.item_units u on u.id = p.count_unit_id
   where public.can_view_inventory()
$$;


--
-- Name: count_routines_assignee_trg(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.count_routines_assignee_trg() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if tg_op = 'UPDATE' and new.default_assignee_id is not distinct from old.default_assignee_id then
    return new;
  end if;
  if new.default_assignee_id is not null and not public.is_assignable_staff(new.default_assignee_id) then
    raise exception 'That person can''t be assigned inventory.' using errcode = '22023';
  end if;
  if tg_op = 'UPDATE' then
    update public.routine_runs rr
       set assignee_id = new.default_assignee_id
     where rr.routine_id = new.id and rr.completed_at is null and rr.skipped_at is null
       and rr.assignee_id is not distinct from old.default_assignee_id
       and not exists (select 1 from public.routine_assignments ra
                        where ra.routine_id = rr.routine_id and ra.due_on = rr.due_on);
  end if;
  return new;
end $$;


--
-- Name: routine_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.routine_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    routine_id uuid NOT NULL,
    due_on date NOT NULL,
    completed_at timestamp with time zone,
    completed_by_email text,
    count_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    skipped_at timestamp with time zone,
    skipped_by_email text,
    assignee_id uuid,
    reminded_on date
);


--
-- Name: create_due_routine_runs(smallint); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_due_routine_runs(p_location_id smallint) RETURNS SETOF public.routine_runs
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare d date := (now() at time zone 'America/New_York')::date;
begin
  return query
  insert into public.routine_runs (routine_id, due_on, assignee_id)
  select x.id, x.due, coalesce(ra.user_id, x.default_assignee_id) from (
    select r.id, r.created_at, r.default_assignee_id,
           case r.frequency
             when 'daily' then d
             when 'weekly' then d - ((extract(dow from d)::int - coalesce(r.weekday, 1) + 7) % 7)
             else case when extract(day from d) >= coalesce(r.month_day, 1)
                       then date_trunc('month', d)::date + coalesce(r.month_day, 1) - 1
                       else (date_trunc('month', d) - interval '1 month')::date + coalesce(r.month_day, 1) - 1 end
           end due
      from public.count_routines r where r.location_id = p_location_id and r.is_active) x
  left join public.routine_assignments ra on ra.routine_id = x.id and ra.due_on = x.due
   where x.due >= (x.created_at at time zone 'America/New_York')::date
  on conflict (routine_id, due_on) do nothing
  returning *;
end $$;


--
-- Name: create_invoice(uuid, text, date, date, numeric, uuid[], text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_invoice(p_vendor_id uuid, p_invoice_number text, p_invoice_date date, p_due_date date DEFAULT NULL::date, p_total numeric DEFAULT NULL::numeric, p_po_ids uuid[] DEFAULT '{}'::uuid[], p_notes text DEFAULT NULL::text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_id uuid; v_email text; v_po uuid;
begin
  perform public.assert_permission('orders.manage');
  if p_vendor_id is null or not exists (select 1 from public.vendors where id = p_vendor_id) then
    raise exception 'Choose a supplier.' using errcode = '22023';
  end if;
  if nullif(trim(coalesce(p_invoice_number, '')), '') is null or char_length(trim(p_invoice_number)) > 60 then
    raise exception 'Enter an invoice number (up to 60 characters).' using errcode = '22023';
  end if;
  if p_invoice_date is null or p_invoice_date > current_date + 1 or p_invoice_date < date '2000-01-01' then
    raise exception 'Enter a valid invoice date.' using errcode = '22023';
  end if;
  if p_due_date is not null and p_due_date < p_invoice_date then
    raise exception 'The due date can''t be before the invoice date.' using errcode = '22023';
  end if;
  if p_total is not null and (p_total < -1000000 or p_total > 1000000) then raise exception 'Enter a valid total.' using errcode = '22023'; end if;
  if char_length(coalesce(p_notes, '')) > 2000 then raise exception 'Keep notes under 2,000 characters.' using errcode = '22023'; end if;
  if coalesce(array_length(p_po_ids, 1), 0) > 20 then raise exception 'Link at most 20 orders.' using errcode = '22023'; end if;
  select email into v_email from public._stock_actor();
  insert into public.invoices (vendor_id, status, invoice_number, invoice_date, due_date, total, notes, uploaded_by_email)
  values (p_vendor_id, 'needs_review', trim(p_invoice_number), p_invoice_date, p_due_date, p_total, nullif(trim(coalesce(p_notes, '')), ''), v_email)
  returning id into v_id;
  foreach v_po in array coalesce(p_po_ids, '{}') loop
    if not exists (select 1 from public.purchase_orders where id = v_po and status <> 'canceled'
                    and (vendor_id is null or vendor_id = p_vendor_id)) then
      raise exception 'One of the orders is canceled or from a different supplier.' using errcode = '22023';
    end if;
    insert into public.invoice_purchase_orders (invoice_id, purchase_order_id, created_by_email)
    values (v_id, v_po, v_email) on conflict do nothing;
  end loop;
  perform public._refresh_invoice_flags(v_id);
  return v_id;
end $$;


--
-- Name: create_orders_from_suggestions(smallint, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_orders_from_suggestions(p_location smallint, p_lines jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare r jsonb; v_po uuid; v_vendor uuid; v_email text; v_ids uuid[] := '{}';
begin
  perform public.assert_permission('orders.manage');
  if not exists (select 1 from public.locations where id = p_location) then raise exception 'Location not found.' using errcode = 'P0002'; end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Choose at least one item.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_lines) > 500 then raise exception 'Too many items in one request.' using errcode = '22023'; end if;
  select email into v_email from public._stock_actor();
  for r in select * from jsonb_array_elements(p_lines) loop
    v_vendor := nullif(r->>'vendor_id', '')::uuid;
    if v_vendor is null or not exists (select 1 from public.vendors where id = v_vendor and is_active) then
      raise exception 'Choose an active supplier for every item.' using errcode = '22023';
    end if;
    perform pg_advisory_xact_lock(hashtext('po-draft:' || p_location || ':' || v_vendor));
    v_po := null;
    select id into v_po from public.purchase_orders
     where location_id = p_location and vendor_id = v_vendor and status = 'open' and order_version = 2
     order by created_at limit 1;
    if v_po is null then
      insert into public.purchase_orders (location_id, vendor_id, status, order_version, created_by_email)
      values (p_location, v_vendor, 'open', 2, v_email) returning id into v_po;
    end if;
    perform public._po_set_draft_line(v_po, nullif(r->>'product_id', '')::uuid, (r->>'units')::numeric, nullif(r->>'unit_id', '')::uuid, false);
    if not (v_po = any(v_ids)) then v_ids := v_ids || v_po; end if;
  end loop;
  return (select jsonb_agg(jsonb_build_object('id', id, 'order_number', order_number) order by order_number)
            from public.purchase_orders where id = any(v_ids));
end $$;


--
-- Name: cron_create_routine_runs(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cron_create_routine_runs() RETURNS TABLE(run_id uuid, due_on date, routine_name text, location_name text, assignee_email text, assignee_name text)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare loc smallint;
begin
  create temp table _new_runs on commit drop as select * from public.routine_runs limit 0;
  for loc in select distinct location_id from public.count_routines where is_active loop
    insert into _new_runs select * from public.create_due_routine_runs(loc);
  end loop;
  return query
    select n.id, n.due_on, r.name, l.name, a.email, a.display_name
      from _new_runs n
      join public.count_routines r on r.id = n.routine_id
      left join public.locations l on l.id = r.location_id
      left join public.admin_users a on a.user_id = n.assignee_id and a.is_active;
end $$;


--
-- Name: cron_routine_reminders(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cron_routine_reminders() RETURNS TABLE(run_id uuid, due_on date, routine_name text, location_name text, assignee_email text, assignee_name text)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare d date := (now() at time zone 'America/New_York')::date;
begin
  return query
  with latest as (
    select distinct on (rr.routine_id) rr.id
      from public.routine_runs rr
      join public.count_routines r on r.id = rr.routine_id and r.is_active
     order by rr.routine_id, rr.due_on desc
  ), marked as (
    update public.routine_runs rr
       set reminded_on = d
      from latest
     where rr.id = latest.id
       and rr.completed_at is null and rr.skipped_at is null
       and rr.due_on <= d
       and rr.reminded_on is distinct from d
    returning rr.id, rr.due_on, rr.routine_id, rr.assignee_id
  )
  select m.id, m.due_on, r.name, l.name, a.email, a.display_name
    from marked m
    join public.count_routines r on r.id = m.routine_id
    left join public.locations l on l.id = r.location_id
    left join public.admin_users a on a.user_id = m.assignee_id and a.is_active;
end $$;


--
-- Name: default_organization_id(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.default_organization_id() RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select id from public.organizations order by created_at limit 1
$$;


--
-- Name: delete_count(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.delete_count(p_count_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_count public.inventory_counts%rowtype; v_moves int; v_order text;
begin
  perform public.assert_permission('inventory.manage');
  select * into v_count from public.inventory_counts where id = p_count_id for update;
  if not found then raise exception 'Count not found.' using errcode='P0002'; end if;

  select coalesce(po.order_number::text, 'an order') into v_order
    from public.purchase_orders po where po.inventory_count_id = p_count_id limit 1;
  if found then
    raise exception 'This count is linked to order %, so it can''t be deleted.', v_order using errcode='P0001';
  end if;

  delete from public.stock_movements where count_id = p_count_id;
  get diagnostics v_moves = row_count;

  update public.routine_runs set completed_at = null, completed_by_email = null, count_id = null
   where count_id = p_count_id or id = v_count.routine_run_id;

  delete from public.inventory_counts where id = p_count_id;
  return jsonb_build_object('adjustments_removed', v_moves);
end $$;


--
-- Name: delete_inventory_count(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.delete_inventory_count(p_count_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform public.assert_permission('inventory.manage');
  delete from public.inventory_counts where id = p_count_id and status = 'draft';
  if not found then
    raise exception 'Only draft inventories can be discarded.' using errcode = 'P0001';
  end if;
end;
$$;


--
-- Name: delete_invoice_payment(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.delete_invoice_payment(p_payment_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_pay public.invoice_payments%rowtype; v public.invoices%rowtype; v_others numeric;
begin
  perform public.assert_permission('invoices.pay');
  select * into v_pay from public.invoice_payments where id = p_payment_id;
  if not found then raise exception 'Payment not found.' using errcode = 'P0002'; end if;
  select * into v from public.invoices where id = v_pay.invoice_id for update;
  if v.voided_at is not null then raise exception 'This invoice was voided.' using errcode = 'P0001'; end if;
  select coalesce(sum(amount), 0) into v_others from public.invoice_payments where invoice_id = v.id and id <> p_payment_id;
  if v_others < -0.005 then
    raise exception 'Deleting this payment would leave refunds larger than what was paid. Delete the refund first.' using errcode = '22023';
  end if;
  delete from public.invoice_payments where id = p_payment_id;
  perform public._invoice_payment_rollup(v.id);
end $$;


--
-- Name: delete_product(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.delete_product(p_product_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_uses text[] := '{}';
  v_n bigint;
begin
  perform public.assert_permission('inventory.manage');

  if not exists (select 1 from public.products where id = p_product_id) then
    raise exception 'That product no longer exists.' using errcode = 'P0002';
  end if;

  select count(distinct count_id) into v_n from (
    select count_id from public.inventory_count_lines where product_id = p_product_id
    union all
    select count_id from public.inventory_count_entries where product_id = p_product_id
  ) c;
  if v_n > 0 then v_uses := v_uses || format('%s count%s', v_n, case when v_n = 1 then '' else 's' end); end if;

  select count(distinct purchase_order_id) into v_n from public.purchase_order_lines where product_id = p_product_id;
  if v_n > 0 then v_uses := v_uses || format('%s order%s', v_n, case when v_n = 1 then '' else 's' end); end if;

  select count(*) into v_n from public.po_receipt_lines where product_id = p_product_id;
  if v_n > 0 then v_uses := v_uses || format('%s receiving record%s', v_n, case when v_n = 1 then '' else 's' end); end if;

  select count(distinct invoice_id) into v_n from public.invoice_lines where product_id = p_product_id;
  if v_n > 0 then v_uses := v_uses || format('%s invoice%s', v_n, case when v_n = 1 then '' else 's' end); end if;

  select count(distinct run_id) into v_n from public.routine_check_items where product_id = p_product_id;
  if v_n > 0 then v_uses := v_uses || format('%s checklist%s', v_n, case when v_n = 1 then '' else 's' end); end if;

  select count(*) into v_n from (
    select 1 from public.stock_movements where product_id = p_product_id
    union all
    select 1 from public.stock_lots where product_id = p_product_id
  ) s;
  if v_n > 0 then v_uses := v_uses || 'stock records'::text; end if;

  if array_length(v_uses, 1) > 0 then
    raise exception 'This product is used on %. Set it to Discontinue instead, or merge it into another product.',
      array_to_string(v_uses, ', ')
      using errcode = 'P0001';
  end if;

  delete from public.products where id = p_product_id;
end $$;


--
-- Name: delete_routine_run(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.delete_routine_run(p_run_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v record;
begin
  perform public.assert_permission('inventory.manage');
  select rr.id, rr.count_id, rr.completed_at, rr.skipped_at into v
    from public.routine_runs rr where rr.id = p_run_id for update;
  if v.id is null then raise exception 'Checklist not found.' using errcode='P0002'; end if;
  if v.count_id is not null then
    raise exception 'This scheduled count has a count attached. Delete the count instead.' using errcode='P0001';
  end if;

  if v.completed_at is null then
    if v.skipped_at is null then
      update public.routine_runs set skipped_at = now(), skipped_by_email = coalesce(auth.jwt()->>'email', 'unknown')
       where id = p_run_id;
    end if;
    return;
  end if;

  update public.inventory_counts set routine_run_id = null where routine_run_id = p_run_id;
  delete from public.routine_runs where id = p_run_id;
end $$;


--
-- Name: dispute_invoice(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.dispute_invoice(p_invoice_id uuid, p_reason text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v public.invoices%rowtype; v_reason text := nullif(trim(coalesce(p_reason, '')), ''); v_email text;
begin
  perform public.assert_permission('orders.manage');
  v := public._invoice_for_edit(p_invoice_id);
  if v.status <> 'needs_review' then raise exception 'Only invoices in review can be disputed.' using errcode = 'P0001'; end if;
  if v_reason is null or char_length(v_reason) < 3 or char_length(v_reason) > 1000 then
    raise exception 'Describe the dispute (3 to 1,000 characters).' using errcode = '22023';
  end if;
  select email into v_email from public._stock_actor();
  update public.invoices set status = 'disputed', disputed_at = now(), disputed_by_email = v_email, dispute_reason = v_reason, updated_at = now()
   where id = p_invoice_id;
end $$;


--
-- Name: end_invoice_dispute(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.end_invoice_dispute(p_invoice_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v public.invoices%rowtype;
begin
  perform public.assert_permission('orders.manage');
  v := public._invoice_for_edit(p_invoice_id);
  if v.status <> 'disputed' then return; end if;
  update public.invoices set status = 'needs_review', updated_at = now() where id = p_invoice_id;
end $$;


--
-- Name: ensure_routine_runs(smallint); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.ensure_routine_runs(p_location_id smallint) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform public.assert_permission('inventory.count');
  perform public.create_due_routine_runs(p_location_id);
end $$;


--
-- Name: finalize_count(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.finalize_count(p_count_id uuid, p_note text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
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
  if v_flagged > 0 and not public.has_permission('inventory.adjust') then
    raise exception '% item(s) have large differences. An inventory manager needs to finalize this count.', v_flagged using errcode='42501';
  end if;
  if v_flagged > 0 and coalesce(trim(p_note), '') = '' then
    raise exception 'Add a note explaining the flagged differences.' using errcode='22023'; end if;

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


--
-- Name: finalize_order_import(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.finalize_order_import(p_import_id uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_imp public.order_imports%rowtype;
  v_email text;
  v_po uuid;
  v_at timestamptz;
  v_bad text;
  v_dup text;
  v_line record;
  v_notes text;
begin
  perform public.assert_permission('orders.manage');
  select email into v_email from public._stock_actor();

  select * into v_imp from public.order_imports where id = p_import_id for update;
  if not found then raise exception 'Uploaded order not found.' using errcode = 'P0002'; end if;
  if v_imp.status <> 'needs_review' then
    raise exception 'Only uploaded orders waiting for review can be imported.' using errcode = 'P0001';
  end if;

  select string_agg(line_no::text, ', ' order by line_no) into v_bad
    from public.order_import_lines
   where import_id = p_import_id and not is_skipped
     and (product_id is null or quantity is null or quantity <= 0);
  if v_bad is not null then
    raise exception 'Match a product and enter a quantity on line %, or skip it.', v_bad using errcode = '22023';
  end if;

  select string_agg(p.brand || ' ' || p.name, ', ') into v_dup from (
    select product_id from public.order_import_lines
     where import_id = p_import_id and not is_skipped
     group by product_id having count(*) > 1) d
    join public.products p on p.id = d.product_id;
  if v_dup is not null then
    raise exception '% appears on more than one line. Combine them into one line or skip the extra.', v_dup using errcode = '22023';
  end if;

  if not exists (select 1 from public.order_import_lines where import_id = p_import_id and not is_skipped) then
    raise exception 'There are no lines to import.' using errcode = '22023';
  end if;

  if exists (select 1 from public.order_import_lines l
              where l.import_id = p_import_id and not l.is_skipped and l.unit_id is not null
                and not exists (select 1 from public.item_units u where u.id = l.unit_id and u.product_id = l.product_id)) then
    raise exception 'A line has a unit that doesn''t belong to its product. Choose the unit again.' using errcode = '22023';
  end if;

  v_at := coalesce((v_imp.order_date::timestamp + time '12:00') at time zone 'America/New_York', now());
  if v_at > now() then v_at := now(); end if;

  v_notes := concat_ws(E'\n',
    'Imported from uploaded order ' || v_imp.file_name ||
      coalesce(' (vendor order #' || v_imp.vendor_order_number || ')', '') || '.',
    v_imp.notes);

  insert into public.purchase_orders (location_id, vendor_id, status, order_version, created_by_email, notes, created_at)
  values (v_imp.location_id, v_imp.vendor_id, 'open', 2, coalesce(v_imp.uploaded_by_email, v_email), left(v_notes, 2000), v_at)
  returning id into v_po;

  for v_line in
    select * from public.order_import_lines where import_id = p_import_id and not is_skipped order by line_no
  loop
    -- An order placed for this location means the product is carried there.
    insert into public.product_locations (product_id, location_id, is_stocked)
    values (v_line.product_id, v_imp.location_id, true)
    on conflict (product_id, location_id) do update set is_stocked = true
      where not public.product_locations.is_stocked;

    perform public._po_set_draft_line(v_po, v_line.product_id, v_line.quantity, v_line.unit_id, true);

    if v_line.unit_price is not null and v_line.unit_price >= 0 then
      update public.purchase_order_lines set est_unit_cost = round(v_line.unit_price, 4)
       where purchase_order_id = v_po and product_id = v_line.product_id;
    end if;

    if v_line.vendor_item_code is not null then
      insert into public.vendor_products (product_id, vendor_id, vendor_item_code)
      values (v_line.product_id, v_imp.vendor_id, v_line.vendor_item_code)
      on conflict do nothing;
    end if;
  end loop;

  update public.purchase_order_lines
     set ordered_at = v_at, ordered_by_email = v_email
   where purchase_order_id = v_po;

  update public.purchase_orders
     set status = 'ordered', ordering_completed_at = v_at, ordering_completed_by_email = v_email
   where id = v_po;

  update public.order_imports
     set status = 'imported', purchase_order_id = v_po, imported_at = now(), imported_by_email = v_email, updated_at = now()
   where id = p_import_id;

  return v_po;
end $$;


--
-- Name: find_auth_user_id(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.find_auth_user_id(p_email text) RETURNS uuid
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform public.assert_permission('users.manage');
  return (select id from auth.users where lower(email) = lower(trim(p_email)) limit 1);
end $$;


--
-- Name: get_vendor_ordering_credentials(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_vendor_ordering_credentials(p_vendor_id uuid) RETURNS TABLE(username text, password text)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_secret jsonb;
begin
  if not (public.has_permission('inventory.manage') or public.has_permission('orders.manage')) then raise exception 'You do not have permission to do that.' using errcode = '42501'; end if;
  select s.decrypted_secret::jsonb into v_secret
  from public.vendor_ordering_credentials c join vault.decrypted_secrets s on s.id = c.secret_id
  where c.vendor_id = p_vendor_id;
  if v_secret is null then return; end if;
  insert into public.vendor_credential_events (vendor_id, action, actor)
    values (p_vendor_id, 'reveal', auth.jwt() ->> 'email');
  return query select v_secret ->> 'username', v_secret ->> 'password';
end $$;


--
-- Name: has_permission(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.has_permission(p_permission text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select public.has_permission_at(p_permission, null);
$$;


--
-- Name: has_permission_at(text, smallint); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.has_permission_at(p_permission text, p_location_id smallint) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (
    select 1
      from public.people pe
      join public.admin_users a on a.user_id = pe.user_id and a.is_active
      join public.person_roles pr on pr.person_id = pe.id
      join public.staff_roles r on r.key = pr.role_key and not r.is_archived
     where pe.user_id = auth.uid() and pe.status = 'active'
       and (p_location_id is null or pr.location_id is null or pr.location_id = p_location_id)
       and (r.grants_all or exists (
             select 1 from public.staff_role_permissions rp
              where rp.role_key = r.key and rp.permission_key = p_permission)));
$$;


--
-- Name: inventory_assert_admin(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.inventory_assert_admin() RETURNS void
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if not public.is_admin() then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
end;
$$;


--
-- Name: inventory_groups_rename_products(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.inventory_groups_rename_products() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
begin
  if new.name is distinct from old.name then
    if tg_table_name = 'inventory_subcategories' then
      update products set category = new.name where subcategory_id = new.id;
    else
      update products set category = new.name where subcategory_id is null and category_id = new.id;
    end if;
  end if;
  return null;
end;
$$;


--
-- Name: inventory_subcategories_fill_code(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.inventory_subcategories_fill_code() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
begin
  new.code := upper(nullif(trim(coalesce(new.code, '')), ''));
  if new.code is null then
    new.code := public.suggest_subcategory_code(new.name, new.id);
  end if;
  return new;
end;
$$;


--
-- Name: inventory_touch_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.inventory_touch_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  new.updated_at := now();
  return new;
end;
$$;


--
-- Name: invoice_payment_history(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.invoice_payment_history(p_invoice_id uuid) RETURNS TABLE(occurred_at timestamp with time zone, action text, actor text, record_id text, old_values jsonb, new_values jsonb)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if not (public.has_permission('orders.manage') or public.has_permission('audit.view')) then
    raise exception 'You do not have permission to do that.' using errcode = '42501';
  end if;
  return query
    with ids as (
      select a.record_id from public.audit_log a
       where a.table_name = 'invoice_payments'
         and coalesce(a.new_values, a.old_values) ->> 'invoice_id' = p_invoice_id::text
      union
      select p.id::text from public.invoice_payments p where p.invoice_id = p_invoice_id)
    select a.occurred_at, a.action, coalesce(a.actor_name, a.actor_email, 'Unknown'), a.record_id, a.old_values, a.new_values
      from public.audit_log a join ids on ids.record_id = a.record_id
     where a.table_name = 'invoice_payments'
     order by a.occurred_at desc, a.id desc
     limit 200;
end $$;


--
-- Name: is_admin(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_admin() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (
    select 1 from public.people pe
      join public.admin_users a on a.user_id = pe.user_id and a.is_active
      join public.person_roles pr on pr.person_id = pe.id
      join public.staff_roles r on r.key = pr.role_key and not r.is_archived
     where pe.user_id = auth.uid() and pe.status = 'active');
$$;


--
-- Name: is_assignable_staff(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_assignable_staff(p_user_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (
    select 1 from public.people pe
      join public.admin_users a on a.user_id = pe.user_id and a.is_active
      join public.person_roles pr on pr.person_id = pe.id
      join public.staff_roles r on r.key = pr.role_key and not r.is_archived
     where pe.user_id = p_user_id and pe.status = 'active'
       and (r.grants_all or exists (select 1 from public.staff_role_permissions rp
                                     where rp.role_key = r.key and rp.permission_key = 'inventory.count')));
$$;


--
-- Name: link_invoice_po(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.link_invoice_po(p_invoice_id uuid, p_po_id uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v public.invoices%rowtype; v_email text;
begin
  perform public.assert_permission('orders.manage');
  v := public._invoice_for_edit(p_invoice_id);
  if not exists (select 1 from public.purchase_orders where id = p_po_id and status <> 'canceled'
                  and (vendor_id is null or v.vendor_id is null or vendor_id = v.vendor_id)) then
    raise exception 'That order is canceled or from a different supplier.' using errcode = '22023';
  end if;
  if (select count(*) from public.invoice_purchase_orders where invoice_id = p_invoice_id) >= 20 then
    raise exception 'Link at most 20 orders.' using errcode = '22023';
  end if;
  select email into v_email from public._stock_actor();
  insert into public.invoice_purchase_orders (invoice_id, purchase_order_id, created_by_email)
  values (p_invoice_id, p_po_id, v_email) on conflict do nothing;
  return public._refresh_invoice_flags(p_invoice_id);
end $$;


--
-- Name: log_staff_password_reset(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.log_staff_password_reset(p_user_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform public.assert_permission('users.manage');
  insert into public.audit_log (actor_id, actor_email, actor_name, table_name, record_id, action)
  values (auth.uid(), auth.jwt() ->> 'email',
          (select display_name from public.admin_users where user_id = auth.uid()),
          'admin_users', p_user_id::text, 'password_reset');
end $$;


--
-- Name: mirror_admin_user_role(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mirror_admin_user_role() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if coalesce(current_setting('app.role_mirror_off', true), '') = 'on' then return null; end if;
  if tg_op = 'INSERT' then
    insert into public.person_roles (person_id, role_key, location_id, source, granted_by)
    select p.id, new.role_key, null, 'manual', new.granted_by
      from public.people p
     where p.user_id = new.user_id
       and not exists (select 1 from public.person_roles pr
                        where pr.person_id = p.id and pr.role_key = new.role_key and pr.source = 'manual');
  elsif tg_op = 'DELETE' then
    delete from public.person_roles pr using public.people p
     where p.id = pr.person_id and p.user_id = old.user_id
       and pr.role_key = old.role_key and pr.source = 'manual';
  end if;
  return null;
end $$;


--
-- Name: mirror_admin_user_to_person(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mirror_admin_user_to_person() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  insert into public.people (user_id, display_name, email)
  values (new.user_id, new.display_name, lower(new.email))
  on conflict (user_id) do update
    set display_name = excluded.display_name, email = excluded.email, updated_at = now();
  return null;
end $$;


--
-- Name: my_staff_profile(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.my_staff_profile() RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select jsonb_build_object(
    'user_id', a.user_id,
    'person_id', pe.id,
    'email', a.email,
    'display_name', a.display_name,
    'is_active', a.is_active and coalesce(pe.status = 'active', false),
    'roles', coalesce((select jsonb_agg(r.key order by r.sort_order)
                         from public.staff_roles r
                        where not r.is_archived
                          and exists (select 1 from public.person_roles pr where pr.person_id = pe.id and pr.role_key = r.key)),
                      '[]'::jsonb),
    'permissions', coalesce((select jsonb_agg(p.key order by p.sort_order)
                               from public.staff_permissions p
                              where exists (
                                select 1 from public.person_roles pr
                                  join public.staff_roles r on r.key = pr.role_key and not r.is_archived
                                 where pr.person_id = pe.id
                                   and (r.grants_all or exists (
                                         select 1 from public.staff_role_permissions rp
                                          where rp.role_key = r.key and rp.permission_key = p.key)))),
                            '[]'::jsonb)
  )
  from public.admin_users a
  left join public.people pe on pe.user_id = a.user_id
  where a.user_id = auth.uid();
$$;


--
-- Name: order_suggestions(smallint); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.order_suggestions(p_location smallint) RETURNS TABLE(product_id uuid, product_label text, category_id smallint, item_kind text, base_unit text, vendor_id uuid, vendor_name text, vendor_item_code text, purchase_unit_id uuid, purchase_unit_name text, pack_factor numeric, min_order_qty numeric, lead_time_days integer, unit_cost numeric, target_base numeric, usable_base numeric, outstanding_base numeric, draft_base numeric, draft_po_id uuid, need_base numeric, suggested_units numeric, suggested_base numeric, below_minimum boolean, last_counted_at timestamp with time zone, is_stale boolean, est_cost numeric)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  with items as (
    select bp.id, bp.brand, bp.name, bp.container_size, bp.category_id, bp.item_kind, bp.base_unit,
           bp.vendor_id as default_vendor_id, bp.units_per_case,
           coalesce(bpl.target_qty_base, bpl.par_level * public._legacy_each_factor(bp.id, bp.units_per_case)) as target
      from public.products bp
      join public.product_locations bpl on bpl.product_id = bp.id and bpl.location_id = p_location
     where public.can_view_inventory() and bpl.status = 'carry' and bpl.is_stocked
  ), base as (
    select i.*, o.vendor_item_code, o.min_order_qty, o.lead_time_days, v.id as vid, v.name as vname,
           pu.id as pu_id, coalesce(pu.name, i.base_unit) as pu_name, coalesce(pu.factor, 1::numeric) as factor,
           coalesce(st.q, 0) as usable, coalesce(os.q, 0) as outstanding,
           dr.purchase_order_id as draft_po, dr.ordered_base as draft_qty, lc.last_at
      from items i
      left join lateral (
        select vp.* from public.vendor_products vp where vp.product_id = i.id
         order by vp.is_preferred desc, (vp.vendor_id = i.default_vendor_id) desc nulls last, vp.created_at limit 1) o on true
      left join public.vendors v on v.id = coalesce(o.vendor_id, i.default_vendor_id)
      left join lateral (
        select iu.id, iu.name, iu.factor from public.item_units iu
         where iu.product_id = i.id and (iu.id = o.purchase_unit_id or (o.purchase_unit_id is null and iu.is_purchase_unit))
         order by (iu.id = o.purchase_unit_id) desc nulls last, iu.factor desc limit 1) pu on true
      left join lateral (
        select sum(m.qty_base) as q from public.stock_movements m
         where m.product_id = i.id and m.location_id = p_location and m.condition = 'usable') st on true
      left join lateral (
        select sum(s.outstanding_base) as q from public.po_line_status s
         where s.product_id = i.id and s.location_id = p_location and s.status = 'ordered') os on true
      left join lateral (
        select s.purchase_order_id, s.ordered_base from public.po_line_status s
         where s.product_id = i.id and s.location_id = p_location and s.status = 'open' and s.order_version = 2 limit 1) dr on true
      left join lateral (
        select max(c.submitted_at) as last_at from public.inventory_count_lines l
          join public.inventory_counts c on c.id = l.count_id
         where l.product_id = i.id and c.location_id = p_location and c.status = 'submitted'
           and (l.qty_base is not null or l.counted_at is not null)) lc on true
  )
  select b.id,
         trim(concat_ws(' ', b.brand, b.name)) || case when coalesce(b.container_size, '') <> '' then ' (' || b.container_size || ')' else '' end,
         b.category_id, b.item_kind, b.base_unit, b.vid, b.vname, b.vendor_item_code,
         b.pu_id, b.pu_name, b.factor, b.min_order_qty, b.lead_time_days,
         round(c.cost_per_base * b.factor, 4), b.target, b.usable, b.outstanding, b.draft_qty, b.draft_po,
         n.need, u.units, u.units * b.factor,
         (r.raw_units > 0 and coalesce(b.min_order_qty, 0) > r.raw_units),
         b.last_at, (b.last_at is null or b.last_at < now() - interval '14 days'),
         case when c.cost_per_base is null then null else round(c.cost_per_base * u.units * b.factor, 2) end
    from base b
    cross join lateral (select greatest(0::numeric, coalesce(b.target, 0) - b.usable - b.outstanding) as need) n
    cross join lateral (select case when n.need = 0 then 0::numeric else ceil(n.need / b.factor - 0.000000001) end as raw_units) r
    cross join lateral (select case when r.raw_units > 0 and coalesce(b.min_order_qty, 0) > r.raw_units then ceil(b.min_order_qty) else r.raw_units end as units) u
    cross join lateral (select public._est_cost_per_base(b.id, b.vid) as cost_per_base) c
$$;


--
-- Name: place_order(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.place_order(p_po_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_po public.purchase_orders%rowtype; v_email text;
begin
  perform public.assert_permission('orders.manage');
  select * into v_po from public.purchase_orders where id = p_po_id for update;
  if not found then raise exception 'Order not found.' using errcode = 'P0002'; end if;
  if v_po.order_version <> 2 then raise exception 'Use the order sheet for this order.' using errcode = 'P0001'; end if;
  if v_po.status = 'ordered' then return; end if;
  if v_po.status <> 'open' then raise exception 'This order can''t be placed.' using errcode = 'P0001'; end if;
  delete from public.purchase_order_lines where purchase_order_id = p_po_id and coalesce(ordered_qty_base, 0) = 0;
  if not exists (select 1 from public.purchase_order_lines where purchase_order_id = p_po_id) then
    raise exception 'Add at least one item before placing the order.' using errcode = 'P0001';
  end if;
  select email into v_email from public._stock_actor();
  update public.purchase_order_lines set ordered_at = now(), ordered_by_email = v_email where purchase_order_id = p_po_id;
  update public.purchase_orders set status = 'ordered', ordering_completed_at = now(), ordering_completed_by_email = v_email where id = p_po_id;
end $$;


--
-- Name: product_locations_rollup_status(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.product_locations_rollup_status() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_pid uuid := coalesce(new.product_id, old.product_id); v_status text;
begin
  select case when bool_or(status = 'carry') then 'carry' when count(*) > 0 then 'discontinue' end
    into v_status from public.product_locations where product_id = v_pid;
  if v_status is not null then
    update public.products set status = v_status where id = v_pid and status is distinct from v_status;
  end if;
  return null;
end $$;


--
-- Name: product_locations_sync_target(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.product_locations_sync_target() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if new.par_level is distinct from old.par_level and new.target_qty_base is not distinct from old.target_qty_base then
    new.target_qty_base := new.par_level * public._legacy_each_factor(
      new.product_id, (select p.units_per_case from public.products p where p.id = new.product_id));
  end if;
  return new;
end $$;


--
-- Name: products_push_status_to_locations(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.products_push_status_to_locations() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if pg_trigger_depth() = 1 and new.status is distinct from old.status then
    update public.product_locations set status = new.status where product_id = new.id and status <> new.status;
  end if;
  return null;
end $$;


--
-- Name: products_sync_category(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.products_sync_category() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
declare
  v_sub_name text;
  v_sub_cat smallint;
begin
  if new.subcategory_id is not null then
    select name, category_id into v_sub_name, v_sub_cat from inventory_subcategories where id = new.subcategory_id;
    new.category_id := v_sub_cat;
    new.category := v_sub_name;
  elsif new.category_id is not null then
    select name into new.category from inventory_categories where id = new.category_id;
  end if;
  new.category := coalesce(new.category, 'Uncategorized');
  return new;
end;
$$;


--
-- Name: products_sync_vendor_name(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.products_sync_vendor_name() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  select name into new.vendor from public.vendors where id = new.vendor_id;
  if new.vendor is null then raise exception 'Unknown vendor'; end if;
  return new;
end $$;


--
-- Name: products_track_vendor(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.products_track_vendor() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if tg_op = 'UPDATE' then
    if old.vendor_id is not distinct from new.vendor_id then return new; end if;
    update public.product_vendor_history set ended_at = now()
      where product_id = new.id and ended_at is null;
  end if;
  insert into public.product_vendor_history (product_id, vendor_id) values (new.id, new.vendor_id);
  return new;
end $$;


--
-- Name: purchase_order_line_set_order_unit(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.purchase_order_line_set_order_unit() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  select coalesce(p.order_unit, 'case') into new.order_unit
    from public.products p where p.id = new.product_id;
  new.order_unit := coalesce(new.order_unit, 'case');
  return new;
end $$;


--
-- Name: purchase_order_lines_set_vendor(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.purchase_order_lines_set_vendor() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if new.vendor_id is null then
    select vendor_id into new.vendor_id from public.products where id = new.product_id;
  end if;
  return new;
end $$;


--
-- Name: record_invoice_payment(uuid, numeric, date, text, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_invoice_payment(p_invoice_id uuid, p_amount numeric, p_paid_on date, p_method text, p_reference text DEFAULT NULL::text, p_notes text DEFAULT NULL::text, p_idempotency_key text DEFAULT NULL::text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v public.invoices%rowtype; v_id uuid; v_email text; v_paid numeric;
begin
  perform public.assert_permission('invoices.pay');
  if p_idempotency_key is not null then
    select id into v_id from public.invoice_payments where idempotency_key = p_idempotency_key;
    if found then
      if not exists (select 1 from public.invoice_payments where id = v_id and invoice_id = p_invoice_id) then
        raise exception 'This payment key belongs to another invoice.' using errcode = '22023';
      end if;
      return v_id;
    end if;
    if char_length(p_idempotency_key) not between 8 and 100 then raise exception 'Invalid payment key.' using errcode = '22023'; end if;
  end if;
  select * into v from public.invoices where id = p_invoice_id for update;
  if not found then raise exception 'Invoice not found.' using errcode = 'P0002'; end if;
  if v.voided_at is not null then raise exception 'This invoice was voided.' using errcode = 'P0001'; end if;
  perform public._validate_payment_fields(p_amount, p_paid_on, p_method, p_reference, p_notes);
  if p_paid_on > current_date + 1 then raise exception 'Enter a valid payment date.' using errcode = '22023'; end if;
  select coalesce(sum(amount), 0) into v_paid from public.invoice_payments where invoice_id = p_invoice_id;
  if p_amount > 0 and v.total is not null and v_paid >= v.total - 0.005 then
    raise exception 'This invoice is already paid in full. Edit an existing payment instead.' using errcode = '22023';
  end if;
  perform public._check_payment_total(v.total, v_paid + p_amount);
  select email into v_email from public._stock_actor();
  insert into public.invoice_payments (invoice_id, amount, paid_on, method, reference, notes, idempotency_key, created_by_email)
  values (p_invoice_id, round(p_amount, 2), p_paid_on, p_method, nullif(trim(coalesce(p_reference, '')), ''),
          nullif(trim(coalesce(p_notes, '')), ''), p_idempotency_key, v_email)
  returning id into v_id;
  perform public._invoice_payment_rollup(p_invoice_id);
  return v_id;
end $$;


--
-- Name: record_line_not_received(uuid, text, text, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_line_not_received(p_line_id uuid, p_reason text, p_note text, p_at timestamp with time zone) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_status text;
  v_ordered integer;
  v_received integer;
  v_note text := nullif(btrim(p_note), '');
begin
  perform public.assert_permission('orders.manage');
  if p_reason is not null and p_reason not in ('partial','cancelled','backordered','discontinued','out_of_stock','other') then
    raise exception 'Choose a valid reason.' using errcode = 'P0001';
  end if;
  if p_reason = 'other' and v_note is null then
    raise exception 'Enter a short reason this item was not received.' using errcode = 'P0001';
  end if;
  if v_note is not null and char_length(v_note) > 50 then
    raise exception 'Reason must be 50 characters or fewer.' using errcode = 'P0001';
  end if;

  select po.status, pol.ordered_qty, pol.received_qty into v_status, v_ordered, v_received
    from public.purchase_order_lines pol
    join public.purchase_orders po on po.id = pol.purchase_order_id
   where pol.id = p_line_id
   for update of po;
  if v_status is null then
    raise exception 'Order line not found.' using errcode = 'P0002';
  end if;
  if v_status <> 'ordered' then
    raise exception 'Mark ordering complete before recording receipts.' using errcode = 'P0001';
  end if;
  if coalesce(v_ordered, 0) = 0 then
    raise exception 'This item was not ordered.' using errcode = 'P0001';
  end if;
  if p_reason is not null and (v_received is null or v_received >= v_ordered) then
    raise exception 'Enter a received quantity below the ordered amount first.' using errcode = 'P0001';
  end if;

  update public.purchase_order_lines
     set not_received_reason = p_reason,
         not_received_note = case when p_reason = 'other' then v_note else null end
   where id = p_line_id;
end $$;


--
-- Name: record_order_line(uuid, integer, text, timestamp with time zone, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_order_line(p_line_id uuid, p_qty integer, p_unit text, p_ordered_at timestamp with time zone, p_notes text, p_not_ordered_reason text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_status text;
  v_rule text;
  v_upc integer;
  v_unit text := p_unit;
  v_reason text := nullif(trim(p_not_ordered_reason), '');
begin
  perform public.assert_permission('orders.manage');
  if p_qty is not null and (p_qty < 0 or p_qty > 100000) then
    raise exception 'Ordered quantity must be between 0 and 100,000.' using errcode = 'P0001';
  end if;
  if p_qty = 0 and v_reason is null then
    raise exception 'Enter a reason this item was not ordered.' using errcode = 'P0001';
  end if;
  if v_reason is not null and char_length(v_reason) > 500 then
    raise exception 'Reason is too long.' using errcode = 'P0001';
  end if;
  if coalesce(p_qty, 0) > 0 and p_ordered_at is null then
    raise exception 'Enter the date the item was ordered.' using errcode = 'P0001';
  end if;
  if p_ordered_at is not null and p_ordered_at > now() + interval '1 day' then
    raise exception 'Order date cannot be in the future.' using errcode = 'P0001';
  end if;

  select po.status, pol.order_unit, greatest(pol.units_per_case, 1)
    into v_status, v_rule, v_upc
    from public.purchase_order_lines pol
    join public.purchase_orders po on po.id = pol.purchase_order_id
   where pol.id = p_line_id
   for update of po;
  if v_status is null then
    raise exception 'Order line not found.' using errcode = 'P0002';
  end if;
  if v_status <> 'open' then
    raise exception 'Ordering is already marked complete for this order.' using errcode = 'P0001';
  end if;

  if p_qty is null then
    v_unit := null;
  elsif v_unit is null or v_unit not in ('case', 'each') then
    raise exception 'Choose cases or each.' using errcode = 'P0001';
  elsif v_rule <> 'either' and v_unit <> v_rule then
    raise exception 'This product can only be ordered %.', case v_rule when 'case' then 'by the case' else 'by the each' end
      using errcode = 'P0001';
  end if;
  if p_qty is not null and v_unit = 'case' and p_qty * v_upc > 100000 then
    raise exception 'Ordered quantity is too large.' using errcode = 'P0001';
  end if;

  update public.purchase_order_lines
     set ordered_qty = case when p_qty is null then null when v_unit = 'case' then p_qty * v_upc else p_qty end,
         ordered_unit = v_unit,
         ordered_at = case when coalesce(p_qty, 0) = 0 then null else p_ordered_at end,
         ordered_by_email = case when p_qty is null then null else auth.jwt() ->> 'email' end,
         notes = nullif(trim(p_notes), ''),
         not_ordered_reason = case when p_qty = 0 then v_reason else null end
   where id = p_line_id;
end $$;


--
-- Name: record_receipt(uuid, text, jsonb, timestamp with time zone, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_receipt(p_po_id uuid, p_idempotency_key text, p_lines jsonb, p_received_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_notes text DEFAULT NULL::text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_po public.purchase_orders%rowtype; v_uid uuid; v_email text; v_receipt uuid; v_at timestamptz; r jsonb;
  v_line public.purchase_order_lines%rowtype; v_product uuid; v_bp public.products%rowtype;
  v_qty numeric; v_cond text; v_cost numeric; v_sub boolean; v_area uuid; v_exp date; v_lot uuid; v_rl uuid; v_notes text;
begin
  perform public.assert_permission('orders.manage');
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 100 then
    raise exception 'Missing receipt key.' using errcode = '22023';
  end if;
  select * into v_po from public.purchase_orders where id = p_po_id for update;
  if not found then raise exception 'Order not found.' using errcode = 'P0002'; end if;
  select id into v_receipt from public.po_receipts where idempotency_key = p_idempotency_key;
  if found then
    if not exists (select 1 from public.po_receipts where id = v_receipt and purchase_order_id = p_po_id) then
      raise exception 'This receipt key belongs to another order.' using errcode = '22023';
    end if;
    return v_receipt;
  end if;
  if v_po.order_version <> 2 then raise exception 'Use the order sheet to receive this order.' using errcode = 'P0001'; end if;
  if v_po.status <> 'ordered' then raise exception 'Only placed orders can be received.' using errcode = 'P0001'; end if;
  v_at := coalesce(p_received_at, now());
  if v_at > now() + interval '5 minutes' then raise exception 'Received time can''t be in the future.' using errcode = '22023'; end if;
  if v_at < v_po.created_at - interval '1 day' then raise exception 'Received time is before the order was created.' using errcode = '22023'; end if;
  if char_length(coalesce(p_notes, '')) > 1000 then raise exception 'Keep notes under 1,000 characters.' using errcode = '22023'; end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Enter at least one received item.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_lines) > 200 then raise exception 'Too many lines in one receipt.' using errcode = '22023'; end if;
  select uid, email into v_uid, v_email from public._stock_actor();

  insert into public.po_receipts (purchase_order_id, received_at, received_by_email, notes, idempotency_key)
  values (p_po_id, v_at, v_email, nullif(trim(coalesce(p_notes, '')), ''), p_idempotency_key) returning id into v_receipt;

  for r in select * from jsonb_array_elements(p_lines) loop
    v_line := null;
    if nullif(r->>'line_id', '') is not null then
      select * into v_line from public.purchase_order_lines where id = (r->>'line_id')::uuid and purchase_order_id = p_po_id;
      if not found then raise exception 'A line doesn''t belong to this order.' using errcode = '22023'; end if;
    end if;
    v_product := coalesce(nullif(r->>'product_id', '')::uuid, v_line.product_id);
    select * into v_bp from public.products where id = v_product;
    if not found then raise exception 'Item not found.' using errcode = 'P0002'; end if;
    v_sub := coalesce((r->>'is_substitute')::boolean, false);
    if v_line.id is not null and v_line.product_id = v_product then v_sub := false; end if;
    if v_line.id is not null and v_line.product_id <> v_product and not v_sub then
      raise exception 'Mark % as a substitute.', v_bp.name using errcode = '22023';
    end if;
    v_qty := (r->>'qty_base')::numeric;
    if v_qty is null or v_qty <= 0 or v_qty > 10000000 then
      raise exception 'Enter a received quantity greater than zero for %.', v_bp.name using errcode = '22023';
    end if;
    v_cond := coalesce(nullif(r->>'condition', ''), 'usable');
    if v_cond not in ('usable', 'damaged', 'quarantined') then raise exception 'Unknown condition.' using errcode = '22023'; end if;
    v_cost := nullif(r->>'unit_cost', '')::numeric;
    if v_cost is not null and (v_cost < 0 or v_cost > 100000) then raise exception 'Enter a valid price.' using errcode = '22023'; end if;
    v_area := nullif(r->>'area_id', '')::uuid;
    if v_area is not null and not exists (
      select 1 from public.storage_areas where id = v_area and location_id = v_po.location_id and is_active) then
      raise exception 'Pick a storage area at this location.' using errcode = '22023';
    end if;
    v_exp := nullif(r->>'expires_on', '')::date;
    v_notes := nullif(trim(coalesce(r->>'notes', '')), '');
    if char_length(v_notes) > 500 then raise exception 'Keep line notes under 500 characters.' using errcode = '22023'; end if;

    v_lot := null;
    if v_exp is not null or v_bp.is_perishable then
      insert into public.stock_lots (product_id, location_id, received_on, expires_on, created_by_email)
      values (v_product, v_po.location_id, v_at::date, coalesce(v_exp, v_at::date + v_bp.shelf_life_days_after_receipt), v_email)
      returning id into v_lot;
    end if;

    insert into public.po_receipt_lines (receipt_id, purchase_order_line_id, product_id, qty_base, condition, unit_cost, is_substitute, area_id, lot_id, notes)
    values (v_receipt, v_line.id, v_product, v_qty, v_cond, v_cost, v_sub, v_area, v_lot, v_notes) returning id into v_rl;

    insert into public.stock_movements (product_id, location_id, area_id, lot_id, condition, qty_base, movement_type, unit_cost,
           occurred_at, user_id, user_email, purchase_order_id, purchase_order_line_id, receipt_id, idempotency_key, notes)
    values (v_product, v_po.location_id, v_area, v_lot, v_cond, v_qty, 'receipt', v_cost,
            v_at, v_uid, v_email, p_po_id, v_line.id, v_receipt, 'receipt-line:' || v_rl, v_notes);
  end loop;

  perform public._po_maybe_close(p_po_id, v_email);
  return v_receipt;
end $$;


--
-- Name: record_receipt_line(uuid, integer, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_receipt_line(p_line_id uuid, p_qty integer, p_received_at timestamp with time zone) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_status text;
  v_ordered integer;
  v_unit text;
  v_upc integer;
  v_each integer;
begin
  perform public.assert_permission('orders.manage');
  if p_qty is not null and (p_qty < 0 or p_qty > 100000) then
    raise exception 'Received quantity must be between 0 and 100,000.' using errcode = 'P0001';
  end if;
  if p_received_at is not null and p_received_at > now() + interval '1 day' then
    raise exception 'Received date cannot be in the future.' using errcode = 'P0001';
  end if;

  select po.status, pol.ordered_qty, coalesce(pol.ordered_unit, 'each'), greatest(pol.units_per_case, 1)
    into v_status, v_ordered, v_unit, v_upc
    from public.purchase_order_lines pol
    join public.purchase_orders po on po.id = pol.purchase_order_id
   where pol.id = p_line_id
   for update of po;
  if v_status is null then
    raise exception 'Order line not found.' using errcode = 'P0002';
  end if;
  if v_status <> 'ordered' then
    raise exception 'Mark ordering complete before recording receipts.' using errcode = 'P0001';
  end if;
  if coalesce(v_ordered, 0) = 0 then
    raise exception 'This item was not ordered.' using errcode = 'P0001';
  end if;
  if p_qty is not null and v_unit = 'case' and p_qty * v_upc > 100000 then
    raise exception 'Received quantity is too large.' using errcode = 'P0001';
  end if;

  v_each := case when p_qty is null then null when v_unit = 'case' then p_qty * v_upc else p_qty end;

  update public.purchase_order_lines
     set received_qty = v_each,
         received_at = case when p_qty is null then null else coalesce(p_received_at, now()) end,
         received_by_email = case when p_qty is null then null else auth.jwt() ->> 'email' end,
         not_received_reason = case when v_each is null or v_each >= v_ordered then null else not_received_reason end,
         not_received_note = case when v_each is null or v_each >= v_ordered then null else not_received_note end
   where id = p_line_id;
end $$;


--
-- Name: record_stock_movement(uuid, smallint, uuid, text, numeric, text, text, text, uuid, timestamp with time zone, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_stock_movement(p_product_id uuid, p_location_id smallint, p_area_id uuid, p_type text, p_qty numeric, p_reason text DEFAULT NULL::text, p_notes text DEFAULT NULL::text, p_condition text DEFAULT 'usable'::text, p_lot_id uuid DEFAULT NULL::uuid, p_occurred_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_idempotency_key text DEFAULT NULL::text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_kind text; v_group uuid; v_qty numeric; v_actor record; v_avail numeric;
begin
  if p_type not in ('waste','spoilage','spill','breakage','loss','retirement','consumption','supplier_return','correction') then
    raise exception 'Unsupported movement type.' using errcode='22023';
  end if;
  if p_type = 'correction' then perform public.assert_permission('inventory.adjust');
  elsif p_type = 'supplier_return' then perform public.assert_permission('orders.manage');
  else perform public.assert_permission('inventory.count'); end if;

  if p_qty is null or p_qty = 0 or abs(p_qty) > 10000000 then raise exception 'Enter a quantity.' using errcode='22023'; end if;
  if p_type <> 'correction' and p_qty < 0 then raise exception 'Enter a positive quantity.' using errcode='22023'; end if;
  if p_type = 'correction' and coalesce(trim(p_reason),'') = '' then raise exception 'Enter a reason for the correction.' using errcode='22023'; end if;
  if p_type in ('waste','spoilage','spill','breakage','loss','retirement') and coalesce(trim(p_reason),'') = '' and coalesce(trim(p_notes),'') = '' then
    raise exception 'Enter a reason or note.' using errcode='22023';
  end if;

  select item_kind into v_kind from public.products where id=p_product_id;
  if v_kind is null then raise exception 'Item not found.' using errcode='P0002'; end if;
  if v_kind = 'reusable' and p_type in ('consumption','waste','spoilage','spill') then
    raise exception 'Reusable items are not consumed. Record breakage, loss, or retirement instead.' using errcode='22023';
  end if;
  if p_area_id is not null and not exists (select 1 from public.storage_areas where id=p_area_id and location_id=p_location_id) then
    raise exception 'That storage area is not at this location.' using errcode='22023';
  end if;

  if p_idempotency_key is not null then
    select group_id into v_group from public.stock_movements where idempotency_key=p_idempotency_key;
    if found then return v_group; end if;
  end if;

  v_qty := case when p_type='correction' then p_qty else -p_qty end;
  if v_qty < 0 then
    v_avail := public._site_balance(p_product_id, p_location_id, null, coalesce(p_condition,'usable'));
    if -v_qty > v_avail then
      raise exception 'Only % on hand in that condition at this location.', trim(to_char(v_avail,'FM999999990.###')) using errcode='22023';
    end if;
  end if;

  select * into v_actor from public._stock_actor();
  v_group := gen_random_uuid();
  insert into public.stock_movements (group_id, product_id, location_id, area_id, lot_id, condition, qty_base, movement_type,
    reason, notes, occurred_at, user_id, user_email, idempotency_key)
  values (v_group, p_product_id, p_location_id, p_area_id, p_lot_id, coalesce(p_condition,'usable'), v_qty, p_type,
    nullif(trim(p_reason),''), nullif(trim(p_notes),''), coalesce(p_occurred_at, now()), v_actor.uid, v_actor.email, p_idempotency_key);
  return v_group;
end $$;


--
-- Name: record_stock_transfer(uuid, smallint, uuid, smallint, uuid, numeric, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_stock_transfer(p_product_id uuid, p_from_location smallint, p_from_area uuid, p_to_location smallint, p_to_area uuid, p_qty numeric, p_notes text DEFAULT NULL::text, p_idempotency_key text DEFAULT NULL::text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_group uuid; v_actor record; v_avail numeric; v_reason text;
begin
  perform public.assert_permission('inventory.count');
  if p_qty is null or p_qty <= 0 or p_qty > 10000000 then raise exception 'Enter a positive quantity.' using errcode='22023'; end if;
  if p_from_location = p_to_location and p_from_area is not distinct from p_to_area then
    raise exception 'Choose a different destination.' using errcode='22023';
  end if;
  if p_from_area is not null and not exists (select 1 from public.storage_areas where id=p_from_area and location_id=p_from_location) then
    raise exception 'The source area is not at that location.' using errcode='22023'; end if;
  if p_to_area is not null and not exists (select 1 from public.storage_areas where id=p_to_area and location_id=p_to_location and is_active) then
    raise exception 'The destination area is not at that location.' using errcode='22023'; end if;
  if not exists (select 1 from public.products where id=p_product_id) then raise exception 'Item not found.' using errcode='P0002'; end if;

  if p_idempotency_key is not null then
    select group_id into v_group from public.stock_movements where idempotency_key=p_idempotency_key||':out';
    if found then return v_group; end if;
  end if;

  v_avail := public._site_balance(p_product_id, p_from_location, case when p_from_location=p_to_location then p_from_area end, 'usable');
  if p_qty > v_avail then
    raise exception 'Only % usable on hand at the source.', trim(to_char(v_avail,'FM999999990.###')) using errcode='22023';
  end if;

  select * into v_actor from public._stock_actor();
  v_group := gen_random_uuid();
  v_reason := case when p_from_location = p_to_location then 'Area transfer' else 'Site transfer' end;
  insert into public.stock_movements (group_id, product_id, location_id, area_id, condition, qty_base, movement_type, reason, notes, occurred_at, user_id, user_email, idempotency_key)
  values (v_group, p_product_id, p_from_location, p_from_area, 'usable', -p_qty, 'transfer_out', v_reason, nullif(trim(p_notes),''), now(), v_actor.uid, v_actor.email, p_idempotency_key||':out'),
         (v_group, p_product_id, p_to_location, p_to_area, 'usable', p_qty, 'transfer_in', v_reason, nullif(trim(p_notes),''), now(), v_actor.uid, v_actor.email, p_idempotency_key||':in');
  return v_group;
end $$;


--
-- Name: refresh_invoice_flags(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.refresh_invoice_flags(p_invoice_id uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform public.assert_permission('orders.manage');
  if not exists (select 1 from public.invoices where id = p_invoice_id) then
    raise exception 'Invoice not found.' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.invoices where id = p_invoice_id and (status = 'approved' or voided_at is not null)) then
    return (select count(*)::integer from public.invoice_flags where invoice_id = p_invoice_id and status = 'open');
  end if;
  return public._refresh_invoice_flags(p_invoice_id);
end $$;


--
-- Name: remove_discontinued_from_open_orders(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.remove_discontinued_from_open_orders() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if new.status = 'discontinue' and old.status is distinct from 'discontinue' then
    delete from public.purchase_order_lines pol
     using public.purchase_orders po
     where pol.product_id = new.product_id
       and po.id = pol.purchase_order_id
       and po.location_id = new.location_id
       and po.status = 'open'
       and pol.ordered_at is null
       and coalesce(pol.ordered_qty, 0) = 0
       and pol.received_qty is null;
  end if;
  return new;
end $$;


--
-- Name: remove_purchase_order_line(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.remove_purchase_order_line(p_line_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform public.assert_permission('orders.manage');
  delete from public.purchase_order_lines pol
   using public.purchase_orders po
   where pol.id = p_line_id
     and po.id = pol.purchase_order_id
     and po.status = 'open'
     and pol.is_added_manually;
  if not found then
    raise exception 'Only manually added items on an open order can be removed.' using errcode = 'P0001';
  end if;
end;
$$;


--
-- Name: reopen_count(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.reopen_count(p_count_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_count public.inventory_counts%rowtype; v_moves int; v_order text;
begin
  perform public.assert_permission('inventory.manage');
  select * into v_count from public.inventory_counts where id = p_count_id for update;
  if not found then raise exception 'Count not found.' using errcode='P0002'; end if;
  if v_count.status <> 'submitted' then raise exception 'This count is already open.' using errcode='P0001'; end if;
  if v_count.count_version <> 2 then raise exception 'Counts from the original count sheet can''t be reopened.' using errcode='P0001'; end if;

  select coalesce(po.order_number::text, 'an order') into v_order
    from public.purchase_orders po where po.inventory_count_id = p_count_id limit 1;
  if found then
    raise exception 'This count is linked to order %, so it can''t be reopened.', v_order using errcode='P0001';
  end if;

  delete from public.stock_movements where count_id = p_count_id;
  get diagnostics v_moves = row_count;

  update public.routine_runs set completed_at = null, completed_by_email = null
   where id = v_count.routine_run_id or count_id = p_count_id;

  update public.inventory_counts
     set status = 'draft', submitted_at = null, submitted_by = null, submitted_by_email = null, updated_at = now()
   where id = p_count_id;

  return jsonb_build_object('adjustments_removed', v_moves);
end $$;


--
-- Name: reopen_invoice(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.reopen_invoice(p_invoice_id uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform public.assert_permission('orders.manage');
  if not exists (select 1 from public.invoices where id = p_invoice_id and status = 'approved') then
    raise exception 'Only approved invoices can be reopened.';
  end if;
  delete from public.product_price_history where invoice_id = p_invoice_id;
  update public.invoices set status = 'needs_review', approved_at = null, approved_by_email = null, updated_at = now()
  where id = p_invoice_id;
  return p_invoice_id;
end;
$$;


--
-- Name: reopen_invoice_flag(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.reopen_invoice_flag(p_flag_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_flag public.invoice_flags%rowtype;
begin
  perform public.assert_permission('orders.manage');
  select * into v_flag from public.invoice_flags where id = p_flag_id for update;
  if not found then raise exception 'Flag not found.' using errcode = 'P0002'; end if;
  perform public._invoice_for_edit(v_flag.invoice_id);
  update public.invoice_flags set status = 'open', resolution_note = null, resolved_by_email = null, resolved_at = null where id = p_flag_id;
  perform public._refresh_invoice_flags(v_flag.invoice_id);
end $$;


--
-- Name: reopen_purchase_order(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.reopen_purchase_order(p_po_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_status text;
begin
  perform public.assert_permission('orders.manage');
  select status into v_status from public.purchase_orders where id = p_po_id for update;
  if v_status is null then
    raise exception 'Order not found.' using errcode = 'P0002';
  end if;
  if v_status <> 'closed' then
    raise exception 'Only closed orders can be reopened.' using errcode = 'P0001';
  end if;
  update public.purchase_orders
     set status = 'ordered', closed_at = null, closed_by_email = null, updated_at = now()
   where id = p_po_id;
end;
$$;


--
-- Name: reopen_purchase_order_ordering(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.reopen_purchase_order_ordering(p_po_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_status text;
begin
  perform public.assert_permission('orders.manage');
  select status into v_status from public.purchase_orders where id = p_po_id for update;
  if v_status is distinct from 'ordered' then
    raise exception 'Only orders awaiting receipt can be reopened.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.purchase_order_lines where purchase_order_id = p_po_id and received_at is not null) then
    raise exception 'Items have already been received on this order. Clear the receipts first.' using errcode = 'P0001';
  end if;
  update public.purchase_orders
     set status = 'open', ordering_completed_at = null, ordering_completed_by_email = null
   where id = p_po_id;
end;
$$;


--
-- Name: resolve_invoice_flag(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.resolve_invoice_flag(p_flag_id uuid, p_note text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_flag public.invoice_flags%rowtype; v_note text := nullif(trim(coalesce(p_note, '')), ''); v_email text;
begin
  perform public.assert_permission('orders.manage');
  select * into v_flag from public.invoice_flags where id = p_flag_id for update;
  if not found then raise exception 'Flag not found.' using errcode = 'P0002'; end if;
  perform public._invoice_for_edit(v_flag.invoice_id);
  if v_flag.kind = 'possible_duplicate' then
    raise exception 'Confirm this isn''t a duplicate instead.' using errcode = 'P0001';
  end if;
  if v_note is null or char_length(v_note) < 3 or char_length(v_note) > 1000 then
    raise exception 'Add a note (3 to 1,000 characters) explaining the resolution.' using errcode = '22023';
  end if;
  select email into v_email from public._stock_actor();
  update public.invoice_flags set status = 'resolved', resolution_note = v_note, resolved_by_email = v_email, resolved_at = now()
   where id = p_flag_id;
  if v_flag.kind = 'no_po' then
    update public.invoices set no_po_note = v_note, updated_at = now() where id = v_flag.invoice_id;
  end if;
end $$;


--
-- Name: routine_check_list(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.routine_check_list(p_run_id uuid) RETURNS TABLE(product_id uuid, area_id uuid)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  with r as (
    select cr.* from public.routine_runs rr join public.count_routines cr on cr.id = rr.routine_id where rr.id = p_run_id),
  items as (
    select p.id from public.products p
      join public.product_locations pl on pl.product_id = p.id
      join r on pl.location_id = r.location_id
     where pl.is_stocked and pl.status = 'carry'
       and ((cardinality(r.category_ids) = 0 and not r.include_perishables)
            or p.category_id = any(r.category_ids)
            or (r.include_perishables and p.is_perishable))
       and (not r.critical_only or pl.low_stock_threshold is not null))
  select i.id, null::uuid from items i where public.can_view_inventory()
  union all
  select isa.product_id, isa.area_id
    from public.item_storage_areas isa
    join public.storage_areas a on a.id = isa.area_id and a.area_type = 'service_station' and a.is_active
    join r on a.location_id = r.location_id
   where r.include_stations and isa.product_id in (select id from items) and public.can_view_inventory()
$$;


--
-- Name: count_routines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.count_routines (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    location_id smallint NOT NULL,
    name text NOT NULL,
    frequency text NOT NULL,
    routine_type text NOT NULL,
    category_ids smallint[] DEFAULT '{}'::smallint[] NOT NULL,
    include_perishables boolean DEFAULT false NOT NULL,
    include_stations boolean DEFAULT false NOT NULL,
    critical_only boolean DEFAULT false NOT NULL,
    weekday smallint,
    month_day smallint,
    is_active boolean DEFAULT true NOT NULL,
    sort_order smallint DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    default_assignee_id uuid,
    CONSTRAINT count_routines_frequency_check CHECK ((frequency = ANY (ARRAY['daily'::text, 'weekly'::text, 'monthly'::text]))),
    CONSTRAINT count_routines_month_day_check CHECK (((month_day >= 1) AND (month_day <= 28))),
    CONSTRAINT count_routines_name_check CHECK (((char_length(TRIM(BOTH FROM name)) >= 1) AND (char_length(TRIM(BOTH FROM name)) <= 80))),
    CONSTRAINT count_routines_routine_type_check CHECK ((routine_type = ANY (ARRAY['check'::text, 'count'::text]))),
    CONSTRAINT count_routines_weekday_check CHECK (((weekday >= 0) AND (weekday <= 6)))
);


--
-- Name: routine_runs_on(public.count_routines, date); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.routine_runs_on(p_routine public.count_routines, p_day date) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    AS $$
  select case p_routine.frequency
    when 'daily' then true
    when 'weekly' then extract(dow from p_day)::int = coalesce(p_routine.weekday, 1)
    else extract(day from p_day)::int = coalesce(p_routine.month_day, 1) end;
$$;


--
-- Name: run_routine_check(uuid, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.run_routine_check(p_run_id uuid, p_items jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v record; v_expected int; v_n int; v_email text := coalesce(auth.jwt()->>'email', 'unknown');
begin
  perform public.assert_permission('inventory.count');
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 3000 then
    raise exception 'Invalid checklist.' using errcode='22023'; end if;

  select rr.id, rr.completed_at, cr.routine_type into v
    from public.routine_runs rr join public.count_routines cr on cr.id = rr.routine_id where rr.id = p_run_id for update of rr;
  if v.id is null then raise exception 'Checklist not found.' using errcode='P0002'; end if;
  if v.completed_at is not null then raise exception 'This checklist is already complete.' using errcode='P0001'; end if;
  if v.routine_type <> 'check' then raise exception 'Start a count for this routine instead.' using errcode='P0001'; end if;

  insert into public.routine_check_items (run_id, product_id, area_id, status, notes, checked_by_email)
  select distinct on (e.pid, e.aid) p_run_id, e.pid, e.aid, e.status, e.notes, v_email
    from (select (x->>'product_id')::uuid pid, nullif(x->>'area_id', '')::uuid aid, x->>'status' status,
                 nullif(trim(left(coalesce(x->>'notes', ''), 500)), '') notes
            from jsonb_array_elements(p_items) x) e
   where exists (select 1 from public.routine_check_list(p_run_id) l
                  where l.product_id = e.pid and l.area_id is not distinct from e.aid);
  get diagnostics v_n = row_count;
  select count(*) into v_expected from public.routine_check_list(p_run_id);
  if v_n < v_expected then raise exception 'Mark every item before completing the checklist.' using errcode='22023'; end if;

  update public.routine_runs set completed_at = now(), completed_by_email = v_email where id = p_run_id;
end $$;


--
-- Name: save_count_line_v2(uuid, numeric, jsonb, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.save_count_line_v2(p_line_id uuid, p_qty_base numeric, p_entry jsonb, p_expected_version integer) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v record; v_new int;
begin
  perform public.assert_permission('inventory.count');
  if p_qty_base is not null and (p_qty_base < 0 or p_qty_base > 100000000) then
    raise exception 'That count is out of range.' using errcode='22023'; end if;
  if p_entry is not null and pg_column_size(p_entry) > 4000 then raise exception 'Count entry is too large.' using errcode='22023'; end if;

  select cl.version, cl.counted_by_email, c.status, c.count_version into v
    from public.inventory_count_lines cl join public.inventory_counts c on c.id = cl.count_id
   where cl.id = p_line_id for update of cl;
  if v.status is null then raise exception 'Count line not found.' using errcode='P0002'; end if;
  if v.status <> 'draft' then raise exception 'This count has already been finalized.' using errcode='P0001'; end if;
  if v.count_version <> 2 then raise exception 'Use the original count sheet for this count.' using errcode='P0001'; end if;
  if v.version <> p_expected_version then
    raise exception '% changed this line. Reload to see their count.', coalesce(v.counted_by_email, 'Someone else') using errcode='40001';
  end if;

  update public.inventory_count_lines
     set qty_base = p_qty_base,
         entry = case when p_qty_base is null then null else p_entry end,
         counted_at = case when p_qty_base is null then null else now() end,
         counted_by = auth.uid(), counted_by_email = auth.jwt()->>'email',
         version = version + 1
   where id = p_line_id returning version into v_new;
  return v_new;
end $$;


--
-- Name: save_location(smallint, text, text, text, boolean, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.save_location(p_id smallint, p_name text, p_address text, p_phone text, p_is_active boolean, p_timezone text DEFAULT NULL::text) RETURNS smallint
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_id smallint := p_id;
  v_name text := trim(p_name);
  v_slug text;
  v_tz text := nullif(trim(p_timezone), '');
begin
  perform public.assert_permission('settings.manage');
  if v_name is null or char_length(v_name) = 0 then raise exception 'Enter a location name'; end if;
  if v_tz is not null and not exists (select 1 from pg_catalog.pg_timezone_names where name = v_tz) then
    raise exception 'Unknown timezone.';
  end if;

  begin
    if v_id is null then
      v_slug := trim(both '-' from regexp_replace(lower(v_name), '[^a-z0-9]+', '-', 'g'));
      if v_slug = '' then v_slug := 'location'; end if;
      if exists (select 1 from public.locations where slug = v_slug) then
        v_slug := v_slug || '-' || substr(md5(random()::text), 1, 4);
      end if;
      insert into public.locations (name, slug, address, phone, is_active, sort_order, timezone)
      values (v_name, v_slug, nullif(trim(p_address), ''), nullif(trim(p_phone), ''), coalesce(p_is_active, true),
              coalesce((select max(sort_order) from public.locations), 0) + 1, coalesce(v_tz, 'America/New_York'))
      returning id into v_id;

      insert into public.product_locations (product_id, location_id, is_stocked, par_level)
      select p.id, v_id, false, 0 from public.products p
      on conflict do nothing;
    else
      update public.locations
         set name = v_name, address = nullif(trim(p_address), ''), phone = nullif(trim(p_phone), ''),
             is_active = coalesce(p_is_active, is_active), timezone = coalesce(v_tz, timezone)
       where id = v_id;
      if not found then raise exception 'Location not found'; end if;
    end if;
  exception when unique_violation then
    raise exception 'Another location already uses that name' using errcode = 'P0001';
  end;
  return v_id;
end $$;


--
-- Name: save_person_access(uuid, text, boolean, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.save_person_access(p_user_id uuid, p_display_name text, p_is_active boolean, p_assignments jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_email text;
  v_name text := nullif(trim(p_display_name), '');
  v_person uuid;
  v_rows record;
begin
  perform public.assert_permission('users.manage');

  if p_assignments is null or jsonb_typeof(p_assignments) <> 'array' or jsonb_array_length(p_assignments) = 0 then
    raise exception 'Assign at least one role.';
  end if;
  if jsonb_array_length(p_assignments) > 100 then raise exception 'Too many role assignments.'; end if;
  if v_name is not null and char_length(v_name) > 120 then raise exception 'Name is too long.'; end if;

  create temp table _assign on commit drop as
    select distinct (e->>'role_key')::text as role_key, nullif(e->>'location_id', '')::smallint as location_id
      from jsonb_array_elements(p_assignments) e;

  if exists (select 1 from _assign a where a.role_key is null
                or not exists (select 1 from public.staff_roles r where r.key = a.role_key and not r.is_archived)) then
    raise exception 'Unknown or archived role.';
  end if;
  if exists (select 1 from _assign a where a.location_id is not null
                and not exists (select 1 from public.locations l where l.id = a.location_id)) then
    raise exception 'Unknown location.';
  end if;
  if exists (select 1 from _assign a join public.staff_roles r on r.key = a.role_key
              where r.grants_all and a.location_id is not null) then
    raise exception 'System Administrator always applies to every location.';
  end if;
  -- An all-locations grant already covers that role everywhere; drop redundant per-location rows.
  delete from _assign a where a.location_id is not null
    and exists (select 1 from _assign b where b.role_key = a.role_key and b.location_id is null);

  select email into v_email from auth.users where id = p_user_id;
  if v_email is null then raise exception 'User account not found.'; end if;

  if p_user_id = auth.uid()
     and (not coalesce(p_is_active, true)
          or not exists (select 1 from _assign where role_key = 'system_admin' and location_id is null))
     and public.has_permission('users.manage')
     and exists (select 1 from public.people pe join public.person_roles pr on pr.person_id = pe.id
                  where pe.user_id = auth.uid() and pr.role_key = 'system_admin') then
    raise exception 'You cannot remove your own System Administrator role or deactivate your own account.';
  end if;

  perform set_config('app.role_mirror_off', 'on', true);

  insert into public.admin_users (user_id, email, display_name, is_active, created_by)
  values (p_user_id, lower(v_email), v_name, coalesce(p_is_active, true), auth.uid())
  on conflict (user_id) do update
    set email = excluded.email, display_name = excluded.display_name,
        is_active = excluded.is_active, updated_at = now();

  select id into v_person from public.people where user_id = p_user_id;

  delete from public.person_roles pr
   where pr.person_id = v_person and pr.source = 'manual'
     and not exists (select 1 from _assign a
                      where a.role_key = pr.role_key and a.location_id is not distinct from pr.location_id);
  insert into public.person_roles (person_id, role_key, location_id, source, granted_by)
  select v_person, a.role_key, a.location_id, 'manual', auth.uid() from _assign a
  on conflict (person_id, role_key, coalesce(location_id, 0::smallint)) do nothing;

  -- Older tables still list role names for the live site until this branch ships.
  delete from public.admin_user_roles ur
   where ur.user_id = p_user_id
     and not exists (select 1 from public.person_roles pr where pr.person_id = v_person and pr.role_key = ur.role_key);
  insert into public.admin_user_roles (user_id, role_key, granted_by)
  select distinct p_user_id, pr.role_key, auth.uid() from public.person_roles pr where pr.person_id = v_person
  on conflict do nothing;

  perform set_config('app.role_mirror_off', 'off', true);

  if not exists (select 1 from public.people pe
                   join public.admin_users a on a.user_id = pe.user_id and a.is_active
                   join public.person_roles pr on pr.person_id = pe.id
                  where pe.status = 'active' and pr.role_key = 'system_admin') then
    raise exception 'At least one active System Administrator is required.';
  end if;
end $$;


--
-- Name: save_staff_role(text, text, text, text[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.save_staff_role(p_key text, p_name text, p_description text, p_permissions text[]) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_key text := nullif(trim(p_key), '');
  v_name text := trim(coalesce(p_name, ''));
  v_desc text := coalesce(trim(p_description), '');
  v_role public.staff_roles%rowtype;
begin
  perform public.assert_permission('users.manage');
  if char_length(v_desc) > 300 then raise exception 'Description is too long.'; end if;
  if p_permissions is not null and exists (select 1 from unnest(p_permissions) k
                                            where k not in (select key from public.staff_permissions)) then
    raise exception 'Unknown permission.';
  end if;

  if v_key is null then
    if char_length(v_name) = 0 or char_length(v_name) > 80 then raise exception 'Enter a role name (up to 80 characters).'; end if;
    if exists (select 1 from public.staff_roles where lower(name) = lower(v_name)) then
      raise exception 'Another role already uses that name.';
    end if;
    v_key := 'role_' || trim(both '_' from regexp_replace(lower(v_name), '[^a-z0-9]+', '_', 'g'));
    if v_key = 'role_' or exists (select 1 from public.staff_roles where key = v_key) then
      v_key := v_key || '_' || substr(md5(random()::text), 1, 4);
    end if;
    insert into public.staff_roles (key, name, description, grants_all, sort_order, source)
    values (v_key, v_name, v_desc, false, coalesce((select max(sort_order) from public.staff_roles), 0) + 1, 'system');
  else
    select * into v_role from public.staff_roles where key = v_key for update;
    if not found then raise exception 'Role not found.'; end if;
    if v_role.source = 'toast' then
      v_name := v_role.name;  -- Toast owns job names.
    elsif char_length(v_name) = 0 or char_length(v_name) > 80 then
      raise exception 'Enter a role name (up to 80 characters).';
    elsif exists (select 1 from public.staff_roles where lower(name) = lower(v_name) and key <> v_key) then
      raise exception 'Another role already uses that name.';
    end if;
    update public.staff_roles set name = v_name, description = v_desc, needs_review = false, updated_at = now()
     where key = v_key;
    if v_role.grants_all then return v_key; end if;  -- Full access is fixed.
  end if;

  delete from public.staff_role_permissions where role_key = v_key and permission_key <> all (coalesce(p_permissions, '{}'));
  insert into public.staff_role_permissions (role_key, permission_key)
  select v_key, k from unnest(coalesce(p_permissions, '{}')) k on conflict do nothing;

  if not exists (select 1 from public.people pe
                   join public.admin_users a on a.user_id = pe.user_id and a.is_active
                   join public.person_roles pr on pr.person_id = pe.id
                   join public.staff_roles r on r.key = pr.role_key and not r.is_archived
                  where pe.status = 'active'
                    and (r.grants_all or exists (select 1 from public.staff_role_permissions rp
                                                  where rp.role_key = r.key and rp.permission_key = 'users.manage'))) then
    raise exception 'At least one active person must keep access to manage users.';
  end if;
  return v_key;
end $$;


--
-- Name: save_staff_user(uuid, text, boolean, text[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.save_staff_user(p_user_id uuid, p_display_name text, p_is_active boolean, p_roles text[]) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_email text;
  v_name text := nullif(trim(p_display_name), '');
begin
  perform public.assert_permission('users.manage');

  if p_roles is null or cardinality(p_roles) = 0 then raise exception 'Assign at least one role.'; end if;
  if exists (select 1 from unnest(p_roles) r where r not in (select key from public.staff_roles)) then
    raise exception 'Unknown role.';
  end if;
  if v_name is not null and char_length(v_name) > 120 then raise exception 'Name is too long.'; end if;

  select email into v_email from auth.users where id = p_user_id;
  if v_email is null then raise exception 'User account not found.'; end if;

  if p_user_id = auth.uid() and (not coalesce(p_is_active, true) or not ('system_admin' = any (p_roles)))
     and exists (select 1 from public.admin_user_roles where user_id = auth.uid() and role_key = 'system_admin') then
    raise exception 'You cannot remove your own System Administrator role or deactivate your own account.';
  end if;

  insert into public.admin_users (user_id, email, display_name, is_active, created_by)
  values (p_user_id, lower(v_email), v_name, coalesce(p_is_active, true), auth.uid())
  on conflict (user_id) do update
    set email = excluded.email, display_name = excluded.display_name,
        is_active = excluded.is_active, updated_at = now();

  delete from public.admin_user_roles where user_id = p_user_id and role_key <> all (p_roles);
  insert into public.admin_user_roles (user_id, role_key, granted_by)
  select p_user_id, r, auth.uid() from unnest(p_roles) r
  on conflict do nothing;

  if not exists (select 1 from public.admin_users a join public.admin_user_roles ur on ur.user_id = a.user_id
                  where a.is_active and ur.role_key = 'system_admin') then
    raise exception 'At least one active System Administrator is required.';
  end if;
end $$;


--
-- Name: save_vendor_contacts(uuid, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.save_vendor_contacts(p_vendor_id uuid, p_contacts jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform public.assert_permission('inventory.manage');
  if jsonb_typeof(p_contacts) <> 'array' or jsonb_array_length(p_contacts) > 20 then
    raise exception 'Invalid contacts';
  end if;
  delete from public.vendor_contacts where vendor_id = p_vendor_id;
  insert into public.vendor_contacts (vendor_id, name, phone, email, sort_order)
  select p_vendor_id, trim(e.value ->> 'name'), nullif(trim(e.value ->> 'phone'), ''),
         nullif(trim(e.value ->> 'email'), ''), (e.ord - 1)::int
  from jsonb_array_elements(p_contacts) with ordinality as e(value, ord);
end $$;


--
-- Name: set_count_cutoff(uuid, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_count_cutoff(p_count_id uuid, p_cutoff timestamp with time zone) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform public.assert_permission('inventory.count');
  if p_cutoff is null or p_cutoff > now() + interval '5 minutes' or p_cutoff < now() - interval '14 days' then
    raise exception 'Choose a cutoff within the last 14 days.' using errcode='22023'; end if;
  update public.inventory_counts set cutoff_at = p_cutoff, updated_at = now()
   where id = p_count_id and status = 'draft' and count_version = 2;
  if not found then raise exception 'Only draft counts can be edited.' using errcode='P0001'; end if;
end $$;


--
-- Name: set_inventory_count_line(uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_inventory_count_line(p_line_id uuid, p_on_hand integer) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_status text;
begin
  perform public.assert_permission('inventory.count');
  if p_on_hand is not null and (p_on_hand < 0 or p_on_hand > 100000) then
    raise exception 'Counts must be between 0 and 100,000.' using errcode = 'P0001';
  end if;

  select c.status into v_status
    from public.inventory_count_lines cl
    join public.inventory_counts c on c.id = cl.count_id
   where cl.id = p_line_id
   for update of c;
  if v_status is null then
    raise exception 'Count line not found.' using errcode = 'P0002';
  end if;
  if v_status <> 'draft' then
    raise exception 'This inventory has already been submitted.' using errcode = 'P0001';
  end if;

  update public.inventory_count_lines
     set on_hand = p_on_hand,
         counted_at = case when p_on_hand is null then null else now() end
   where id = p_line_id;
end;
$$;


--
-- Name: set_invoice_scheduled(uuid, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_invoice_scheduled(p_invoice_id uuid, p_scheduled boolean) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v public.invoices%rowtype;
begin
  perform public.assert_permission('invoices.pay');
  select * into v from public.invoices where id = p_invoice_id for update;
  if not found then raise exception 'Invoice not found.' using errcode = 'P0002'; end if;
  if v.payment_status not in ('unpaid', 'scheduled') then
    raise exception 'Only unpaid invoices can be scheduled.' using errcode = 'P0001';
  end if;
  update public.invoices set payment_status = case when p_scheduled then 'scheduled' else 'unpaid' end, updated_at = now()
   where id = p_invoice_id;
end $$;


--
-- Name: set_po_draft_line(uuid, uuid, numeric, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_po_draft_line(p_po_id uuid, p_product_id uuid, p_units numeric, p_unit_id uuid DEFAULT NULL::uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_po public.purchase_orders%rowtype;
begin
  perform public.assert_permission('orders.manage');
  select * into v_po from public.purchase_orders where id = p_po_id for update;
  if not found then raise exception 'Order not found.' using errcode = 'P0002'; end if;
  if v_po.order_version <> 2 or v_po.status <> 'open' then
    raise exception 'Only draft orders can be edited.' using errcode = 'P0001';
  end if;
  perform public._po_set_draft_line(p_po_id, p_product_id, p_units, p_unit_id,
    not exists (select 1 from public.purchase_order_lines where purchase_order_id = p_po_id and product_id = p_product_id and not is_added_manually));
end $$;


--
-- Name: set_routine_assignment(uuid, date, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_routine_assignment(p_routine_id uuid, p_due_on date, p_user_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare r public.count_routines;
begin
  perform public.assert_permission('inventory.manage');
  select * into r from public.count_routines where id = p_routine_id;
  if not found then raise exception 'That routine no longer exists.' using errcode = 'P0002'; end if;
  if p_due_on < (now() at time zone 'America/New_York')::date then
    raise exception 'Pick today or a future date.' using errcode = '22023';
  end if;
  if p_due_on > (now() at time zone 'America/New_York')::date + 366 then
    raise exception 'Pick a date within the next year.' using errcode = '22023';
  end if;
  if not public.routine_runs_on(r, p_due_on) then
    raise exception 'This routine isn''t scheduled on that date.' using errcode = '22023';
  end if;
  if p_user_id is null then
    delete from public.routine_assignments where routine_id = p_routine_id and due_on = p_due_on;
  else
    if not public.is_assignable_staff(p_user_id) then
      raise exception 'That person can''t be assigned inventory.' using errcode = '22023';
    end if;
    insert into public.routine_assignments (routine_id, due_on, user_id) values (p_routine_id, p_due_on, p_user_id)
    on conflict (routine_id, due_on) do update set user_id = excluded.user_id, created_by = auth.uid(), created_at = now();
  end if;
  update public.routine_runs set assignee_id = coalesce(p_user_id, r.default_assignee_id)
   where routine_id = p_routine_id and due_on = p_due_on and completed_at is null and skipped_at is null;
end $$;


--
-- Name: set_staff_role_archived(text, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_staff_role_archived(p_key text, p_archived boolean) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform public.assert_permission('users.manage');
  if exists (select 1 from public.staff_roles where key = p_key and grants_all) then
    raise exception 'System Administrator cannot be archived.';
  end if;
  update public.staff_roles set is_archived = coalesce(p_archived, false), updated_at = now() where key = p_key;
  if not found then raise exception 'Role not found.'; end if;
  if not exists (select 1 from public.people pe
                   join public.admin_users a on a.user_id = pe.user_id and a.is_active
                   join public.person_roles pr on pr.person_id = pe.id
                   join public.staff_roles r on r.key = pr.role_key and not r.is_archived
                  where pe.status = 'active'
                    and (r.grants_all or exists (select 1 from public.staff_role_permissions rp
                                                  where rp.role_key = r.key and rp.permission_key = 'users.manage'))) then
    raise exception 'At least one active person must keep access to manage users.';
  end if;
end $$;


--
-- Name: set_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  new.updated_at = now();
  return new;
end;
$$;


--
-- Name: set_vendor_ordering_credentials(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_vendor_ordering_credentials(p_vendor_id uuid, p_username text, p_password text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_secret_id uuid;
  v_existing jsonb;
  v_password text := p_password;
  v_actor text := auth.jwt() ->> 'email';
begin
  perform public.assert_permission('inventory.manage');
  if not exists (select 1 from public.vendors
                 where id = p_vendor_id and ordering_method = 'online' and online_account_type = 'shared') then
    raise exception 'Shared logins can only be saved for vendors that order online with a shared account';
  end if;
  if p_username is null or char_length(trim(p_username)) = 0 or char_length(p_username) > 254 then
    raise exception 'Enter a username';
  end if;
  if v_password is not null and char_length(v_password) > 512 then raise exception 'Password is too long'; end if;

  select secret_id into v_secret_id from public.vendor_ordering_credentials where vendor_id = p_vendor_id;
  if v_password is null or v_password = '' then
    if v_secret_id is null then raise exception 'Enter a password'; end if;
    select decrypted_secret::jsonb into v_existing from vault.decrypted_secrets where id = v_secret_id;
    v_password := v_existing ->> 'password';
  end if;

  if v_secret_id is null then
    v_secret_id := vault.create_secret(
      jsonb_build_object('username', trim(p_username), 'password', v_password)::text,
      'vendor_ordering_' || p_vendor_id::text,
      'Shared ordering login for vendor ' || p_vendor_id::text);
    insert into public.vendor_ordering_credentials (vendor_id, secret_id, updated_by)
      values (p_vendor_id, v_secret_id, v_actor);
  else
    perform vault.update_secret(v_secret_id,
      jsonb_build_object('username', trim(p_username), 'password', v_password)::text);
    update public.vendor_ordering_credentials set updated_at = now(), updated_by = v_actor
      where vendor_id = p_vendor_id;
  end if;
  insert into public.vendor_credential_events (vendor_id, action, actor) values (p_vendor_id, 'set', v_actor);
end $$;


--
-- Name: staff_display_names(text[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.staff_display_names(p_emails text[]) RETURNS TABLE(email text, display_name text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select a.email, nullif(btrim(a.display_name), '')
    from public.admin_users a
   where public.is_admin()
     and lower(a.email) = any (select lower(e) from unnest(p_emails) e)
   limit 500;
$$;


--
-- Name: start_count_v2(smallint, text, uuid[], smallint[], uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.start_count_v2(p_location_id smallint, p_scope text DEFAULT 'full'::text, p_area_ids uuid[] DEFAULT NULL::uuid[], p_category_ids smallint[] DEFAULT NULL::smallint[], p_routine_run_id uuid DEFAULT NULL::uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_id uuid; v_scope text; v_areas uuid[]; v_cats smallint[]; v_run record; v_n int;
begin
  perform public.assert_permission('inventory.count');
  perform 1 from public.locations where id = p_location_id and is_active;
  if not found then raise exception 'That location is not available for counts.' using errcode='P0001'; end if;

  select id into v_id from public.inventory_counts where location_id = p_location_id and status = 'draft';
  if v_id is not null then return v_id; end if;

  if p_routine_run_id is not null then
    select rr.id, rr.completed_at, cr.location_id, cr.category_ids, cr.routine_type into v_run
      from public.routine_runs rr join public.count_routines cr on cr.id = rr.routine_id where rr.id = p_routine_run_id;
    if v_run.id is null or v_run.location_id <> p_location_id or v_run.routine_type <> 'count' then
      raise exception 'That scheduled count was not found for this location.' using errcode='P0002'; end if;
    if v_run.completed_at is not null then raise exception 'That scheduled count is already complete.' using errcode='P0001'; end if;
    v_areas := null;
    v_cats := nullif(v_run.category_ids, '{}'::smallint[]);
  else
    v_areas := nullif(p_area_ids, '{}'::uuid[]);
    v_cats := nullif(p_category_ids, '{}'::smallint[]);
  end if;
  v_scope := case when v_areas is null and v_cats is null then 'full' else 'partial' end;
  if p_scope not in ('full','partial') then raise exception 'Unknown count scope.' using errcode='22023'; end if;
  if v_areas is not null and exists (select 1 from unnest(v_areas) a where not exists
       (select 1 from public.storage_areas s where s.id = a and s.location_id = p_location_id)) then
    raise exception 'One of those areas is not at this location.' using errcode='22023'; end if;

  begin
    insert into public.inventory_counts (location_id, count_date, created_by, created_by_email, count_version,
                                         scope, scope_area_ids, scope_category_ids, cutoff_at, routine_run_id)
    values (p_location_id, (now() at time zone 'America/New_York')::date, auth.uid(), auth.jwt()->>'email', 2,
            v_scope, v_areas, v_cats, now(), p_routine_run_id)
    returning id into v_id;
  exception when unique_violation then
    select id into v_id from public.inventory_counts where location_id = p_location_id and status = 'draft';
    return v_id;
  end;

  insert into public.inventory_count_lines (count_id, product_id, sku, brand, product_name, container_size, units_per_case,
    vendor, category, product_status, par_level, on_hand, on_order, sort_order, area_id, method)
  with items as (
    select p.*, coalesce(pl.par_level, 0) par, pl.status loc_status
      from public.products p
      join public.product_locations pl on pl.product_id = p.id and pl.location_id = p_location_id
     where ((pl.is_stocked and pl.status = 'carry')
            or exists (select 1 from public.stock_balances b where b.product_id = p.id and b.location_id = p_location_id
                        and b.condition = 'usable' and b.qty_base <> 0))
       and (v_cats is null or p.category_id = any(v_cats))
  ), placed as (
    select i.id pid, a.id aid, a.sort_order asort, isa.shelf_order shelf
      from items i join public.item_storage_areas isa on isa.product_id = i.id
      join public.storage_areas a on a.id = isa.area_id and a.location_id = p_location_id and a.is_active
     where v_areas is null or a.id = any(v_areas)
    union all
    select i.id, null, 32767, i.sort_order from items i
     where v_areas is null and not exists (
       select 1 from public.item_storage_areas isa join public.storage_areas a on a.id = isa.area_id
        where isa.product_id = i.id and a.location_id = p_location_id and a.is_active)
  )
  select v_id, i.id, i.sku, i.brand, i.name, i.container_size, i.units_per_case, i.vendor, i.category, i.loc_status,
         case when i.loc_status = 'carry' then i.par else 0 end, null, 0,
         row_number() over (order by pl.asort, pl.shelf, i.brand, i.name), pl.aid, i.count_method
    from placed pl join items i on i.id = pl.pid;
  get diagnostics v_n = row_count;
  if v_n = 0 then raise exception 'Nothing to count in that scope.' using errcode='P0001'; end if;

  if p_routine_run_id is not null then
    update public.routine_runs set count_id = v_id where id = p_routine_run_id;
  end if;
  return v_id;
end $$;


--
-- Name: start_inventory_count(smallint, date); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.start_inventory_count(p_location_id smallint, p_count_date date DEFAULT NULL::date) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_id uuid;
begin
  perform public.assert_permission('inventory.count');

  perform 1 from public.locations where id = p_location_id and is_active;
  if not found then
    raise exception 'That location is not available for counts.' using errcode = 'P0001';
  end if;

  select id into v_id from public.inventory_counts
   where location_id = p_location_id and status = 'draft';
  if v_id is not null then
    return v_id;
  end if;

  begin
    insert into public.inventory_counts (location_id, count_date, created_by, created_by_email)
    values (
      p_location_id,
      coalesce(p_count_date, (now() at time zone 'America/New_York')::date),
      auth.uid(),
      auth.jwt() ->> 'email'
    )
    returning id into v_id;
  exception when unique_violation then
    select id into v_id from public.inventory_counts
     where location_id = p_location_id and status = 'draft';
    return v_id;
  end;

  insert into public.inventory_count_lines (
    count_id, product_id, sku, brand, product_name, container_size, units_per_case,
    vendor, category, product_status, par_level, on_hand, on_order, sort_order
  )
  with last_counts as (
    select distinct on (cl.product_id) cl.product_id, cl.on_hand
      from public.inventory_count_lines cl
      join public.inventory_counts c on c.id = cl.count_id
     where c.location_id = p_location_id
       and c.status = 'submitted'
       and cl.on_hand is not null
     order by cl.product_id, c.count_date desc, c.submitted_at desc
  ),
  on_order as (
    select pol.product_id, sum(pol.ordered_qty)::integer as qty
      from public.purchase_order_lines pol
      join public.purchase_orders po on po.id = pol.purchase_order_id
     where po.location_id = p_location_id
       and po.status <> 'closed'
       and pol.ordered_qty > 0
       and pol.received_at is null
     group by pol.product_id
  )
  select
    v_id, p.id, p.sku, p.brand, p.name, p.container_size, p.units_per_case,
    p.vendor, p.category, pl.status,
    case when pl.status = 'carry' then pl.par_level else 0 end,
    null,
    coalesce(oo.qty, 0),
    row_number() over (
      order by array_position(array['Beer','Wine','Liquor','RTD Cocktail','NA Beverage','Mixer','Other'], p.category),
               p.sort_order, p.brand, p.name
    )
  from public.products p
  join public.product_locations pl
    on pl.product_id = p.id and pl.location_id = p_location_id and pl.is_stocked
  left join last_counts lc on lc.product_id = p.id
  left join on_order oo on oo.product_id = p.id
  where pl.status = 'carry'
     or coalesce(lc.on_hand, 0) > 0
     or coalesce(oo.qty, 0) > 0;

  return v_id;
end;
$$;


--
-- Name: submit_inventory_count(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.submit_inventory_count(p_count_id uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_count public.inventory_counts%rowtype;
  v_po uuid;
  v_missing integer;
begin
  perform public.assert_permission('inventory.count');

  select * into v_count from public.inventory_counts where id = p_count_id for update;
  if not found then
    raise exception 'Inventory not found.' using errcode = 'P0002';
  end if;
  if v_count.status <> 'draft' then
    raise exception 'This inventory has already been submitted.' using errcode = 'P0001';
  end if;

  select count(*) into v_missing
    from public.inventory_count_lines where count_id = p_count_id and on_hand is null;
  if v_missing > 0 then
    raise exception '% item(s) still need a count. Enter 0 for anything that is out.', v_missing
      using errcode = 'P0001';
  end if;

  -- On-order reflects orders placed but not yet received at submission time.
  update public.inventory_count_lines cl
     set on_order = coalesce((
       select sum(pol.ordered_qty)::integer
         from public.purchase_order_lines pol
         join public.purchase_orders po on po.id = pol.purchase_order_id
        where po.location_id = v_count.location_id
          and po.status <> 'closed'
          and pol.product_id = cl.product_id
          and pol.ordered_qty > 0
          and pol.received_at is null
     ), 0)
   where cl.count_id = p_count_id;

  update public.inventory_counts
     set status = 'submitted',
         submitted_at = now(),
         submitted_by = auth.uid(),
         submitted_by_email = auth.jwt() ->> 'email'
   where id = p_count_id;

  insert into public.purchase_orders (location_id, inventory_count_id, created_by_email)
  values (v_count.location_id, p_count_id, auth.jwt() ->> 'email')
  returning id into v_po;

  insert into public.purchase_order_lines (
    purchase_order_id, product_id, sku, brand, product_name, container_size, units_per_case,
    vendor, category, par_level, on_hand, on_order, suggested_qty, suggested_cases, sort_order
  )
  select v_po, s.product_id, s.sku, s.brand, s.product_name, s.container_size, s.units_per_case,
         s.vendor, s.category, s.par_level, s.on_hand, s.on_order, s.need,
         ceil(s.need::numeric / s.units_per_case)::integer, s.sort_order
    from (
      select cl.*,
             case when cl.product_status = 'carry'
                  then greatest(cl.par_level - (cl.on_hand + cl.on_order), 0)
                  else 0 end as need
        from public.inventory_count_lines cl
       where cl.count_id = p_count_id
    ) s
   where s.need > 0;

  return v_po;
end;
$$;


--
-- Name: suggest_subcategory_code(text, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.suggest_subcategory_code(p_name text, p_exclude integer DEFAULT NULL::integer) RETURNS text
    LANGUAGE plpgsql STABLE
    SET search_path TO 'public'
    AS $$
declare
  v_letters text := regexp_replace(upper(coalesce(p_name, '')), '[^A-Z]', '', 'g');
  v_words text[] := array_remove(regexp_split_to_array(trim(regexp_replace(upper(coalesce(p_name, '')), '[^A-Z]+', ' ', 'g')), ' '), '');
  v_cand text;
  i integer;
begin
  if length(v_letters) < 2 then v_letters := rpad(coalesce(nullif(v_letters, ''), 'X'), 2, 'X'); end if;

  if coalesce(array_length(v_words, 1), 0) >= 2 then
    v_cand := left(v_words[1], 1) || left(v_words[2], 1);
    if not exists (select 1 from inventory_subcategories where code = v_cand and id is distinct from p_exclude) then
      return v_cand;
    end if;
  end if;
  -- First letter plus a consonant, then plus any later letter.
  for i in 2..length(v_letters) loop
    v_cand := left(v_letters, 1) || substr(v_letters, i, 1);
    if substr(v_letters, i, 1) !~ '[AEIOU]'
       and not exists (select 1 from inventory_subcategories where code = v_cand and id is distinct from p_exclude) then
      return v_cand;
    end if;
  end loop;
  for i in 2..length(v_letters) loop
    v_cand := left(v_letters, 1) || substr(v_letters, i, 1);
    if not exists (select 1 from inventory_subcategories where code = v_cand and id is distinct from p_exclude) then
      return v_cand;
    end if;
  end loop;
  for i in 2..99 loop
    v_cand := left(v_letters, 1) || i::text;
    if not exists (select 1 from inventory_subcategories where code = v_cand and id is distinct from p_exclude) then
      return v_cand;
    end if;
  end loop;
  raise exception 'Could not pick a code for subcategory %', p_name;
end;
$$;


--
-- Name: unlink_invoice_po(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.unlink_invoice_po(p_invoice_id uuid, p_po_id uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform public.assert_permission('orders.manage');
  perform public._invoice_for_edit(p_invoice_id);
  delete from public.invoice_purchase_orders where invoice_id = p_invoice_id and purchase_order_id = p_po_id;
  return public._refresh_invoice_flags(p_invoice_id);
end $$;


--
-- Name: update_inventory_count(uuid, date, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_inventory_count(p_count_id uuid, p_count_date date, p_notes text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform public.assert_permission('inventory.count');
  update public.inventory_counts
     set count_date = coalesce(p_count_date, count_date),
         notes = nullif(trim(p_notes), '')
   where id = p_count_id and status = 'draft';
  if not found then
    raise exception 'Only draft inventories can be edited.' using errcode = 'P0001';
  end if;
end;
$$;


--
-- Name: update_inventory_settings(numeric, numeric); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_inventory_settings(p_tolerance_pct numeric, p_tolerance_abs numeric) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_email text;
begin
  perform public.assert_permission('inventory.manage');
  if p_tolerance_pct is null or p_tolerance_pct < 0 or p_tolerance_pct > 100
     or p_tolerance_abs is null or p_tolerance_abs < 0 or p_tolerance_abs > 10000 then
    raise exception 'Enter a valid price tolerance.' using errcode = '22023';
  end if;
  select email into v_email from public._stock_actor();
  update public.inventory_settings set match_tolerance_pct = p_tolerance_pct, match_tolerance_abs = p_tolerance_abs,
         updated_at = now(), updated_by_email = v_email where id;
end $$;


--
-- Name: update_invoice_payment(uuid, numeric, date, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_invoice_payment(p_payment_id uuid, p_amount numeric, p_paid_on date, p_method text, p_reference text DEFAULT NULL::text, p_notes text DEFAULT NULL::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_pay public.invoice_payments%rowtype; v public.invoices%rowtype; v_others numeric;
begin
  perform public.assert_permission('invoices.pay');
  select * into v_pay from public.invoice_payments where id = p_payment_id;
  if not found then raise exception 'Payment not found.' using errcode = 'P0002'; end if;
  select * into v from public.invoices where id = v_pay.invoice_id for update;
  if v.voided_at is not null then raise exception 'This invoice was voided.' using errcode = 'P0001'; end if;
  perform public._validate_payment_fields(p_amount, p_paid_on, p_method, p_reference, p_notes);
  if p_paid_on > current_date + 1 then raise exception 'Enter a valid payment date.' using errcode = '22023'; end if;
  select coalesce(sum(amount), 0) into v_others from public.invoice_payments where invoice_id = v.id and id <> p_payment_id;
  perform public._check_payment_total(v.total, v_others + p_amount);
  update public.invoice_payments set
    amount = round(p_amount, 2), paid_on = p_paid_on, method = p_method,
    reference = nullif(trim(coalesce(p_reference, '')), ''), notes = nullif(trim(coalesce(p_notes, '')), '')
  where id = p_payment_id;
  perform public._invoice_payment_rollup(v.id);
end $$;


--
-- Name: update_invoice_v2_fields(uuid, date, numeric, numeric, numeric, numeric); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_invoice_v2_fields(p_invoice_id uuid, p_due_date date, p_freight numeric, p_credits numeric, p_tolerance_pct numeric DEFAULT NULL::numeric, p_tolerance_abs numeric DEFAULT NULL::numeric) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v public.invoices%rowtype;
begin
  perform public.assert_permission('orders.manage');
  v := public._invoice_for_edit(p_invoice_id);
  if p_due_date is not null and v.invoice_date is not null and p_due_date < v.invoice_date then
    raise exception 'The due date can''t be before the invoice date.' using errcode = '22023';
  end if;
  if (p_freight is not null and (p_freight < 0 or p_freight > 1000000)) or (p_credits is not null and (p_credits < 0 or p_credits > 1000000)) then
    raise exception 'Enter freight and credits as positive amounts.' using errcode = '22023';
  end if;
  if (p_tolerance_pct is not null and (p_tolerance_pct < 0 or p_tolerance_pct > 100))
     or (p_tolerance_abs is not null and (p_tolerance_abs < 0 or p_tolerance_abs > 10000)) then
    raise exception 'Enter a valid price tolerance.' using errcode = '22023';
  end if;
  update public.invoices set due_date = p_due_date, freight = p_freight, credits = p_credits,
         match_tolerance_pct = p_tolerance_pct, match_tolerance_abs = p_tolerance_abs, updated_at = now()
   where id = p_invoice_id;
  return public._refresh_invoice_flags(p_invoice_id);
end $$;


--
-- Name: update_purchase_order_notes(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_purchase_order_notes(p_po_id uuid, p_notes text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform public.assert_permission('orders.manage');
  if p_notes is not null and char_length(p_notes) > 2000 then
    raise exception 'Notes are limited to 2,000 characters.' using errcode = 'P0001';
  end if;
  update public.purchase_orders set notes = nullif(trim(p_notes), '')
   where id = p_po_id and status <> 'closed';
  if not found then
    raise exception 'Closed orders cannot be edited.' using errcode = 'P0001';
  end if;
end;
$$;


--
-- Name: vendors_drop_stale_credentials(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.vendors_drop_stale_credentials() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_secret_id uuid;
begin
  if tg_op = 'DELETE' or new.ordering_method is distinct from 'online' or new.online_account_type is distinct from 'shared' then
    delete from public.vendor_ordering_credentials where vendor_id = old.id returning secret_id into v_secret_id;
    if v_secret_id is not null then delete from vault.secrets where id = v_secret_id; end if;
  end if;
  return coalesce(new, old);
end $$;


--
-- Name: vendors_propagate_name(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.vendors_propagate_name() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  update public.products set vendor = new.name where vendor_id = new.id;
  return new;
end $$;


--
-- Name: void_invoice(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.void_invoice(p_invoice_id uuid, p_reason text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v public.invoices%rowtype; v_reason text := nullif(trim(coalesce(p_reason, '')), ''); v_email text;
begin
  perform public.assert_permission('invoices.pay');
  select * into v from public.invoices where id = p_invoice_id for update;
  if not found then raise exception 'Invoice not found.' using errcode = 'P0002'; end if;
  if v.voided_at is not null then return; end if;
  if v_reason is null or char_length(v_reason) < 3 or char_length(v_reason) > 1000 then
    raise exception 'Give a reason for voiding (3 to 1,000 characters).' using errcode = '22023';
  end if;
  if v.amount_paid > 0.005 then raise exception 'Record a refund for the payments before voiding.' using errcode = 'P0001'; end if;
  select email into v_email from public._stock_actor();
  delete from public.product_price_history where invoice_id = p_invoice_id;
  update public.invoices set voided_at = now(), voided_by_email = v_email, void_reason = v_reason, payment_status = 'void', updated_at = now()
   where id = p_invoice_id;
end $$;


--
-- Name: admin_user_roles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.admin_user_roles (
    user_id uuid NOT NULL,
    role_key text NOT NULL,
    granted_at timestamp with time zone DEFAULT now() NOT NULL,
    granted_by uuid
);


--
-- Name: admin_users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.admin_users (
    user_id uuid NOT NULL,
    email text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    display_name text,
    is_active boolean DEFAULT true NOT NULL,
    created_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT admin_users_display_name_check CHECK (((display_name IS NULL) OR (char_length(display_name) <= 120)))
);


--
-- Name: artist_genres; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.artist_genres (
    artist_id uuid NOT NULL,
    genre_id smallint NOT NULL
);


--
-- Name: artists; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.artists (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slug text NOT NULL,
    name text NOT NULL,
    description text,
    hometown text,
    website_url text,
    image_url text,
    facebook_url text,
    instagram_url text,
    youtube_url text,
    spotify_url text,
    bandcamp_url text,
    tiktok_url text,
    x_url text,
    social_links jsonb DEFAULT '{}'::jsonb NOT NULL,
    contact_email text,
    contact_phone text,
    notes text,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    apple_music_url text,
    soundcloud_url text,
    CONSTRAINT artists_name_not_blank CHECK ((length(btrim(name)) > 0)),
    CONSTRAINT artists_slug_format CHECK ((slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'::text)),
    CONSTRAINT artists_social_links_is_object CHECK ((jsonb_typeof(social_links) = 'object'::text))
);


--
-- Name: audit_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.audit_log (
    id bigint NOT NULL,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    actor_id uuid,
    actor_email text,
    actor_name text,
    table_name text NOT NULL,
    record_id text,
    action text NOT NULL,
    old_values jsonb,
    new_values jsonb,
    changed_fields text[],
    CONSTRAINT audit_log_action_check CHECK ((action = ANY (ARRAY['insert'::text, 'update'::text, 'delete'::text, 'password_reset'::text])))
);


--
-- Name: audit_log_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.audit_log ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.audit_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: event_artists; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_artists (
    event_id uuid NOT NULL,
    artist_id uuid NOT NULL,
    set_start_time time without time zone,
    set_end_time time without time zone,
    sort_order smallint DEFAULT 100 NOT NULL
);


--
-- Name: event_occurrence_overrides; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_occurrence_overrides (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    occurrence_date date NOT NULL,
    is_cancelled boolean DEFAULT false NOT NULL,
    override_title text,
    override_start_time time without time zone,
    override_end_time time without time zone,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    override_description text
);


--
-- Name: event_types; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_types (
    id smallint NOT NULL,
    slug text NOT NULL,
    name text NOT NULL,
    description text,
    color_hex text NOT NULL,
    text_color_hex text DEFAULT '#FFFFFF'::text NOT NULL,
    icon text,
    detail_table text,
    default_occurrence_type public.occurrence_type DEFAULT 'point_in_time'::public.occurrence_type NOT NULL,
    sort_order smallint DEFAULT 100 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT event_types_color_hex_format CHECK ((color_hex ~* '^#[0-9a-f]{6}$'::text)),
    CONSTRAINT event_types_detail_table_allowed CHECK (((detail_table IS NULL) OR (detail_table = 'artists'::text))),
    CONSTRAINT event_types_slug_format CHECK ((slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'::text)),
    CONSTRAINT event_types_text_color_hex_format CHECK ((text_color_hex ~* '^#[0-9a-f]{6}$'::text))
);


--
-- Name: event_types_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.event_types ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.event_types_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_type_id smallint NOT NULL,
    title text NOT NULL,
    description text,
    short_description text,
    occurrence_type public.occurrence_type NOT NULL,
    start_date date NOT NULL,
    end_date date,
    start_time time without time zone,
    end_time time without time zone,
    is_all_day boolean GENERATED ALWAYS AS ((start_time IS NULL)) STORED,
    recurrence_frequency public.recurrence_frequency,
    recurrence_interval smallint DEFAULT 1 NOT NULL,
    recurrence_days_of_week smallint[],
    recurrence_day_of_month smallint,
    recurrence_week_of_month smallint,
    recurrence_end_date date,
    location text,
    image_url text,
    cta_label text,
    cta_url text,
    price_text text,
    is_featured boolean DEFAULT false NOT NULL,
    is_published boolean DEFAULT true NOT NULL,
    is_cancelled boolean DEFAULT false NOT NULL,
    sort_order smallint DEFAULT 100 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT events_all_day_has_no_times CHECK (((occurrence_type <> 'all_day'::public.occurrence_type) OR ((start_time IS NULL) AND (end_time IS NULL) AND (end_date IS NULL)))),
    CONSTRAINT events_multi_day_requires_end_date CHECK (((occurrence_type <> 'multi_day'::public.occurrence_type) OR ((end_date IS NOT NULL) AND (end_date > start_date)))),
    CONSTRAINT events_non_recurring_has_no_recurrence CHECK (((occurrence_type = 'recurring'::public.occurrence_type) OR ((recurrence_frequency IS NULL) AND (recurrence_days_of_week IS NULL) AND (recurrence_day_of_month IS NULL) AND (recurrence_week_of_month IS NULL) AND (recurrence_end_date IS NULL)))),
    CONSTRAINT events_point_in_time_requires_times CHECK (((occurrence_type <> 'point_in_time'::public.occurrence_type) OR ((start_time IS NOT NULL) AND (end_time IS NOT NULL) AND (end_date IS NULL)))),
    CONSTRAINT events_recurrence_day_of_month_valid CHECK (((recurrence_day_of_month IS NULL) OR ((recurrence_day_of_month >= 1) AND (recurrence_day_of_month <= 31)))),
    CONSTRAINT events_recurrence_days_valid CHECK (((recurrence_days_of_week IS NULL) OR (recurrence_days_of_week <@ ARRAY[(0)::smallint, (1)::smallint, (2)::smallint, (3)::smallint, (4)::smallint, (5)::smallint, (6)::smallint]))),
    CONSTRAINT events_recurrence_end_after_start CHECK (((recurrence_end_date IS NULL) OR (recurrence_end_date >= start_date))),
    CONSTRAINT events_recurrence_interval_positive CHECK ((recurrence_interval >= 1)),
    CONSTRAINT events_recurrence_week_of_month_valid CHECK (((recurrence_week_of_month IS NULL) OR ((recurrence_week_of_month >= '-1'::integer) AND (recurrence_week_of_month <= 5)))),
    CONSTRAINT events_recurring_requires_frequency CHECK (((occurrence_type <> 'recurring'::public.occurrence_type) OR ((recurrence_frequency IS NOT NULL) AND (end_date IS NULL)))),
    CONSTRAINT events_time_pair CHECK (((start_time IS NULL) = (end_time IS NULL))),
    CONSTRAINT events_title_not_blank CHECK ((length(btrim(title)) > 0)),
    CONSTRAINT events_weekly_requires_days CHECK (((recurrence_frequency IS DISTINCT FROM 'weekly'::public.recurrence_frequency) OR ((recurrence_days_of_week IS NOT NULL) AND (array_length(recurrence_days_of_week, 1) >= 1))))
);


--
-- Name: genres; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.genres (
    id smallint NOT NULL,
    slug text NOT NULL,
    name text NOT NULL,
    sort_order smallint DEFAULT 100 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT genres_slug_format CHECK ((slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'::text))
);


--
-- Name: genres_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.genres ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.genres_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: inventory_categories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_categories (
    id smallint NOT NULL,
    slug text NOT NULL,
    name text NOT NULL,
    default_kind text DEFAULT 'consumable'::text NOT NULL,
    default_frequency text DEFAULT 'weekly'::text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT inventory_categories_default_frequency_check CHECK ((default_frequency = ANY (ARRAY['daily'::text, 'weekly'::text, 'monthly'::text]))),
    CONSTRAINT inventory_categories_default_kind_check CHECK ((default_kind = ANY (ARRAY['consumable'::text, 'reusable'::text]))),
    CONSTRAINT inventory_categories_name_check CHECK (((char_length(TRIM(BOTH FROM name)) >= 1) AND (char_length(TRIM(BOTH FROM name)) <= 80))),
    CONSTRAINT inventory_categories_slug_check CHECK ((slug ~ '^[a-z0-9-]{2,40}$'::text))
);


--
-- Name: inventory_categories_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.inventory_categories ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.inventory_categories_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: inventory_count_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_count_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    count_id uuid NOT NULL,
    product_id uuid NOT NULL,
    area_id uuid,
    shelf_order integer DEFAULT 0 NOT NULL,
    qty_base numeric(14,4),
    entry jsonb,
    method text,
    expected_qty_base numeric(14,4),
    flag text,
    notes text,
    counted_by uuid,
    counted_by_email text,
    counted_at timestamp with time zone,
    version integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT inventory_count_entries_flag_check CHECK ((flag = ANY (ARRAY['large_variance'::text, 'unusual'::text]))),
    CONSTRAINT inventory_count_entries_method_check CHECK ((method = ANY (ARRAY['units'::text, 'packs'::text, 'partial'::text, 'weight'::text, 'volume'::text, 'keg'::text, 'zero'::text]))),
    CONSTRAINT inventory_count_entries_notes_check CHECK (((notes IS NULL) OR (char_length(notes) <= 500))),
    CONSTRAINT inventory_count_entries_qty_base_check CHECK (((qty_base IS NULL) OR (qty_base >= (0)::numeric)))
);


--
-- Name: inventory_count_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_count_lines (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    count_id uuid NOT NULL,
    product_id uuid NOT NULL,
    sku text NOT NULL,
    brand text NOT NULL,
    product_name text NOT NULL,
    container_size text NOT NULL,
    units_per_case integer NOT NULL,
    vendor text NOT NULL,
    category text NOT NULL,
    product_status text NOT NULL,
    par_level integer DEFAULT 0 NOT NULL,
    on_hand integer,
    on_order integer DEFAULT 0 NOT NULL,
    counted_at timestamp with time zone,
    sort_order integer DEFAULT 0 NOT NULL,
    area_id uuid,
    lot_id uuid,
    qty_base numeric,
    entry jsonb,
    method text,
    counted_by uuid,
    counted_by_email text,
    version integer DEFAULT 0 NOT NULL,
    expected_qty numeric,
    flag text,
    CONSTRAINT inventory_count_lines_entry_check CHECK (((entry IS NULL) OR (pg_column_size(entry) <= 4000))),
    CONSTRAINT inventory_count_lines_flag_check CHECK (((flag IS NULL) OR (flag = ANY (ARRAY['variance'::text, 'not_counted'::text])))),
    CONSTRAINT inventory_count_lines_on_hand_check CHECK (((on_hand >= 0) AND (on_hand <= 100000))),
    CONSTRAINT inventory_count_lines_on_order_check CHECK ((on_order >= 0)),
    CONSTRAINT inventory_count_lines_qty_base_check CHECK (((qty_base IS NULL) OR ((qty_base >= (0)::numeric) AND (qty_base <= (100000000)::numeric))))
);


--
-- Name: inventory_counts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_counts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    location_id smallint NOT NULL,
    count_date date NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    notes text,
    created_by uuid,
    created_by_email text,
    submitted_at timestamp with time zone,
    submitted_by uuid,
    submitted_by_email text,
    source text DEFAULT 'app'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    count_version smallint DEFAULT 1 NOT NULL,
    scope text,
    scope_area_ids uuid[],
    scope_category_ids smallint[],
    cutoff_at timestamp with time zone,
    routine_run_id uuid,
    CONSTRAINT inventory_counts_check CHECK (((status = 'draft'::text) OR (submitted_at IS NOT NULL))),
    CONSTRAINT inventory_counts_count_version_check CHECK ((count_version = ANY (ARRAY[1, 2]))),
    CONSTRAINT inventory_counts_notes_check CHECK (((notes IS NULL) OR (char_length(notes) <= 2000))),
    CONSTRAINT inventory_counts_scope_check CHECK ((scope = ANY (ARRAY['full'::text, 'partial'::text]))),
    CONSTRAINT inventory_counts_source_check CHECK ((source = ANY (ARRAY['app'::text, 'spreadsheet_import'::text]))),
    CONSTRAINT inventory_counts_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'submitted'::text])))
);


--
-- Name: inventory_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_settings (
    id boolean DEFAULT true NOT NULL,
    match_tolerance_pct numeric DEFAULT 2 NOT NULL,
    match_tolerance_abs numeric DEFAULT 0.50 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by_email text,
    CONSTRAINT inventory_settings_id_check CHECK (id),
    CONSTRAINT inventory_settings_match_tolerance_abs_check CHECK (((match_tolerance_abs >= (0)::numeric) AND (match_tolerance_abs <= (10000)::numeric))),
    CONSTRAINT inventory_settings_match_tolerance_pct_check CHECK (((match_tolerance_pct >= (0)::numeric) AND (match_tolerance_pct <= (100)::numeric)))
);


--
-- Name: inventory_subcategories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_subcategories (
    id integer NOT NULL,
    category_id smallint NOT NULL,
    name text NOT NULL,
    frequency_override text,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    code text NOT NULL,
    CONSTRAINT inventory_subcategories_code_check CHECK ((code ~ '^[A-Z][A-Z0-9]{1,2}$'::text)),
    CONSTRAINT inventory_subcategories_frequency_override_check CHECK ((frequency_override = ANY (ARRAY['daily'::text, 'weekly'::text, 'monthly'::text]))),
    CONSTRAINT inventory_subcategories_name_check CHECK (((char_length(TRIM(BOTH FROM name)) >= 1) AND (char_length(TRIM(BOTH FROM name)) <= 80)))
);


--
-- Name: inventory_subcategories_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.inventory_subcategories ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.inventory_subcategories_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: invoice_files; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.invoice_files (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    invoice_id uuid NOT NULL,
    path text NOT NULL,
    name text NOT NULL,
    size integer NOT NULL,
    sha256 text,
    mime text DEFAULT 'application/pdf'::text NOT NULL,
    page_order integer DEFAULT 0 NOT NULL,
    is_uploaded boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    uploaded_by_email text,
    CONSTRAINT invoice_files_mime_check CHECK ((mime = ANY (ARRAY['application/pdf'::text, 'image/jpeg'::text, 'image/png'::text, 'image/webp'::text, 'image/heic'::text, 'image/heif'::text]))),
    CONSTRAINT invoice_files_name_check CHECK ((char_length(name) <= 200)),
    CONSTRAINT invoice_files_size_check CHECK (((size > 0) AND (size <= 20971520)))
);


--
-- Name: invoice_flags; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.invoice_flags (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    invoice_id uuid NOT NULL,
    invoice_line_id uuid,
    purchase_order_line_id uuid,
    other_invoice_id uuid,
    kind text NOT NULL,
    fingerprint text NOT NULL,
    detail text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    resolution_note text,
    resolved_by_email text,
    resolved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT invoice_flags_detail_check CHECK ((char_length(detail) <= 500)),
    CONSTRAINT invoice_flags_kind_check CHECK ((kind = ANY (ARRAY['possible_duplicate'::text, 'no_po'::text, 'over_billed'::text, 'not_invoiced'::text, 'price_variance'::text, 'unmatched_line'::text, 'substitute'::text, 'damaged_billed'::text, 'header_mismatch'::text]))),
    CONSTRAINT invoice_flags_resolution_note_check CHECK ((char_length(COALESCE(resolution_note, ''::text)) <= 1000)),
    CONSTRAINT invoice_flags_status_check CHECK ((status = ANY (ARRAY['open'::text, 'resolved'::text, 'confirmed'::text])))
);


--
-- Name: invoice_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.invoice_lines (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    invoice_id uuid NOT NULL,
    line_no integer NOT NULL,
    line_type text DEFAULT 'product'::text NOT NULL,
    vendor_item_code text,
    description text NOT NULL,
    quantity numeric(12,3),
    unit text,
    unit_price numeric(12,4),
    extended_price numeric(12,2),
    product_id uuid,
    purchase_order_line_id uuid,
    match_source text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    list_unit_price numeric(12,4),
    unit_discount numeric(12,4),
    unit_name text,
    unit_factor numeric,
    qty_base numeric,
    CONSTRAINT invoice_lines_description_check CHECK ((length(description) <= 300)),
    CONSTRAINT invoice_lines_line_type_check CHECK ((line_type = ANY (ARRAY['product'::text, 'deposit'::text, 'credit'::text, 'fee'::text, 'tax'::text, 'other'::text]))),
    CONSTRAINT invoice_lines_match_source_check CHECK ((match_source = ANY (ARRAY['code'::text, 'ai'::text, 'manual'::text]))),
    CONSTRAINT invoice_lines_unit_check CHECK (((unit IS NULL) OR (unit = ANY (ARRAY['case'::text, 'each'::text, 'unit'::text])))),
    CONSTRAINT invoice_lines_unit_discount_check CHECK (((unit_discount IS NULL) OR (unit_discount >= (0)::numeric))),
    CONSTRAINT invoice_lines_v2_check CHECK (((char_length(COALESCE(unit_name, ''::text)) <= 40) AND ((unit_factor IS NULL) OR (unit_factor > (0)::numeric)) AND ((unit <> 'unit'::text) OR (unit_factor IS NOT NULL)))),
    CONSTRAINT invoice_lines_vendor_item_code_check CHECK (((vendor_item_code IS NULL) OR (length(vendor_item_code) <= 60)))
);


--
-- Name: invoice_purchase_orders; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.invoice_purchase_orders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    invoice_id uuid NOT NULL,
    purchase_order_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_email text
);


--
-- Name: po_receipt_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.po_receipt_lines (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    receipt_id uuid NOT NULL,
    purchase_order_line_id uuid,
    product_id uuid NOT NULL,
    qty_base numeric(14,4) NOT NULL,
    condition text DEFAULT 'usable'::text NOT NULL,
    unit_cost numeric(14,6),
    is_substitute boolean DEFAULT false NOT NULL,
    area_id uuid,
    lot_id uuid,
    notes text,
    CONSTRAINT po_receipt_lines_condition_check CHECK ((condition = ANY (ARRAY['usable'::text, 'damaged'::text, 'quarantined'::text]))),
    CONSTRAINT po_receipt_lines_notes_check CHECK (((notes IS NULL) OR (char_length(notes) <= 500))),
    CONSTRAINT po_receipt_lines_qty_base_check CHECK ((qty_base > (0)::numeric)),
    CONSTRAINT po_receipt_lines_unit_cost_check CHECK (((unit_cost IS NULL) OR (unit_cost >= (0)::numeric)))
);


--
-- Name: purchase_order_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.purchase_order_lines (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    purchase_order_id uuid NOT NULL,
    product_id uuid NOT NULL,
    sku text NOT NULL,
    brand text NOT NULL,
    product_name text NOT NULL,
    container_size text NOT NULL,
    units_per_case integer NOT NULL,
    vendor text NOT NULL,
    category text NOT NULL,
    par_level integer DEFAULT 0 NOT NULL,
    on_hand integer DEFAULT 0 NOT NULL,
    on_order integer DEFAULT 0 NOT NULL,
    suggested_qty integer DEFAULT 0 NOT NULL,
    suggested_cases integer DEFAULT 0 NOT NULL,
    ordered_qty integer,
    ordered_at timestamp with time zone,
    ordered_by_email text,
    received_qty integer,
    received_at timestamp with time zone,
    received_by_email text,
    notes text,
    is_added_manually boolean DEFAULT false NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    vendor_id uuid,
    order_unit text DEFAULT 'case'::text NOT NULL,
    ordered_unit text,
    not_ordered_reason text,
    not_received_reason text,
    not_received_note text,
    unit_factor numeric(14,4),
    purchase_unit_name text,
    ordered_qty_base numeric(14,4),
    est_unit_cost numeric(14,4),
    closed_short_qty_base numeric(14,4) DEFAULT 0 NOT NULL,
    closed_short_reason text,
    CONSTRAINT purchase_order_lines_check CHECK (((ordered_qty IS NULL) OR (ordered_qty = 0) OR (ordered_at IS NOT NULL))),
    CONSTRAINT purchase_order_lines_check1 CHECK (((received_qty IS NULL) OR (received_at IS NOT NULL))),
    CONSTRAINT purchase_order_lines_closed_short_qty_base_check CHECK ((closed_short_qty_base >= (0)::numeric)),
    CONSTRAINT purchase_order_lines_closed_short_reason_check CHECK (((closed_short_reason IS NULL) OR (char_length(closed_short_reason) <= 300))),
    CONSTRAINT purchase_order_lines_not_ordered_reason_check CHECK (((not_ordered_reason IS NULL) OR (char_length(not_ordered_reason) <= 500))),
    CONSTRAINT purchase_order_lines_not_received_note_check CHECK (((not_received_note IS NULL) OR ((char_length(not_received_note) >= 1) AND (char_length(not_received_note) <= 50)))),
    CONSTRAINT purchase_order_lines_not_received_other_check CHECK ((((not_received_reason = 'other'::text) = (not_received_note IS NOT NULL)) OR ((not_received_reason IS NULL) AND (not_received_note IS NULL)))),
    CONSTRAINT purchase_order_lines_not_received_reason_check CHECK ((not_received_reason = ANY (ARRAY['partial'::text, 'cancelled'::text, 'backordered'::text, 'discontinued'::text, 'out_of_stock'::text, 'other'::text]))),
    CONSTRAINT purchase_order_lines_notes_check CHECK (((notes IS NULL) OR (char_length(notes) <= 500))),
    CONSTRAINT purchase_order_lines_order_unit_check CHECK ((order_unit = ANY (ARRAY['case'::text, 'each'::text, 'either'::text]))),
    CONSTRAINT purchase_order_lines_ordered_qty_base_check CHECK (((ordered_qty_base IS NULL) OR (ordered_qty_base >= (0)::numeric))),
    CONSTRAINT purchase_order_lines_ordered_qty_check CHECK (((ordered_qty >= 0) AND (ordered_qty <= 100000))),
    CONSTRAINT purchase_order_lines_ordered_unit_check CHECK ((ordered_unit = ANY (ARRAY['case'::text, 'each'::text]))),
    CONSTRAINT purchase_order_lines_received_qty_check CHECK (((received_qty >= 0) AND (received_qty <= 100000))),
    CONSTRAINT purchase_order_lines_suggested_cases_check CHECK ((suggested_cases >= 0)),
    CONSTRAINT purchase_order_lines_suggested_qty_check CHECK ((suggested_qty >= 0)),
    CONSTRAINT purchase_order_lines_unit_factor_check CHECK (((unit_factor IS NULL) OR (unit_factor > (0)::numeric)))
);


--
-- Name: purchase_orders; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.purchase_orders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_number integer NOT NULL,
    location_id smallint NOT NULL,
    inventory_count_id uuid,
    status text DEFAULT 'open'::text NOT NULL,
    notes text,
    created_by_email text,
    ordering_completed_at timestamp with time zone,
    ordering_completed_by_email text,
    closed_at timestamp with time zone,
    closed_by_email text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    vendor_id uuid,
    order_version smallint DEFAULT 1 NOT NULL,
    canceled_at timestamp with time zone,
    canceled_by_email text,
    cancel_reason text,
    CONSTRAINT purchase_orders_cancel_reason_check CHECK (((cancel_reason IS NULL) OR (char_length(cancel_reason) <= 300))),
    CONSTRAINT purchase_orders_notes_check CHECK (((notes IS NULL) OR (char_length(notes) <= 2000))),
    CONSTRAINT purchase_orders_order_version_check CHECK ((order_version = ANY (ARRAY[1, 2]))),
    CONSTRAINT purchase_orders_status_check CHECK ((status = ANY (ARRAY['open'::text, 'ordered'::text, 'closed'::text, 'canceled'::text])))
);


--
-- Name: po_line_status; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.po_line_status WITH (security_invoker='true') AS
 SELECT pol.id AS line_id,
    pol.purchase_order_id,
    po.location_id,
    po.vendor_id,
    po.status,
    po.order_version,
    pol.product_id,
    q.ordered_base,
    q.received_base,
    q.damaged_base,
    pol.closed_short_qty_base,
        CASE
            WHEN ((po.order_version = 1) AND ((pol.received_qty IS NOT NULL) OR (pol.not_received_reason IS NOT NULL))) THEN (0)::numeric
            ELSE GREATEST((0)::numeric, ((q.ordered_base - q.received_base) - pol.closed_short_qty_base))
        END AS outstanding_base
   FROM ((public.purchase_order_lines pol
     JOIN public.purchase_orders po ON ((po.id = pol.purchase_order_id)))
     CROSS JOIN LATERAL ( SELECT COALESCE(pol.ordered_qty_base, ((COALESCE(pol.ordered_qty, 0))::numeric * public._legacy_each_factor(pol.product_id, pol.units_per_case))) AS ordered_base,
            (COALESCE(( SELECT sum(rl.qty_base) AS sum
                   FROM public.po_receipt_lines rl
                  WHERE ((rl.purchase_order_line_id = pol.id) AND (rl.condition <> 'damaged'::text))), (0)::numeric) + ((COALESCE(pol.received_qty, 0))::numeric * public._legacy_each_factor(pol.product_id, pol.units_per_case))) AS received_base,
            COALESCE(( SELECT sum(rl.qty_base) AS sum
                   FROM public.po_receipt_lines rl
                  WHERE ((rl.purchase_order_line_id = pol.id) AND (rl.condition = 'damaged'::text))), (0)::numeric) AS damaged_base) q);


--
-- Name: invoice_match; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.invoice_match WITH (security_invoker='true') AS
 SELECT l.invoice_id,
    pol.purchase_order_id,
    po.order_number,
    pol.id AS po_line_id,
    pol.product_id,
    TRIM(BOTH FROM concat_ws(' '::text, pol.brand, pol.product_name)) AS product_label,
    s.ordered_base,
    s.received_base,
    s.damaged_base,
    s.outstanding_base,
    (pol.est_unit_cost / NULLIF(COALESCE(pol.unit_factor, (1)::numeric), (0)::numeric)) AS po_cost_per_base,
    rc.cost_per_base AS receipt_cost_per_base,
    COALESCE(iv.all_base, (0)::numeric) AS invoiced_base,
    COALESCE(iv.this_base, (0)::numeric) AS invoiced_base_this,
    (iv.this_amount / NULLIF(iv.this_base, (0)::numeric)) AS invoice_cost_per_base
   FROM (((((public.invoice_purchase_orders l
     JOIN public.purchase_orders po ON ((po.id = l.purchase_order_id)))
     JOIN public.purchase_order_lines pol ON ((pol.purchase_order_id = l.purchase_order_id)))
     JOIN public.po_line_status s ON ((s.line_id = pol.id)))
     LEFT JOIN LATERAL ( SELECT (sum((rl.qty_base * rl.unit_cost)) / NULLIF(sum(rl.qty_base), (0)::numeric)) AS cost_per_base
           FROM public.po_receipt_lines rl
          WHERE ((rl.purchase_order_line_id = pol.id) AND (rl.unit_cost IS NOT NULL) AND (rl.condition <> 'damaged'::text))) rc ON (true))
     LEFT JOIN LATERAL ( SELECT sum(il.qty_base) AS all_base,
            sum(il.qty_base) FILTER (WHERE (il.invoice_id = l.invoice_id)) AS this_base,
            sum((il.quantity * il.unit_price)) FILTER (WHERE (il.invoice_id = l.invoice_id)) AS this_amount
           FROM (public.invoice_lines il
             JOIN public.invoices i ON ((i.id = il.invoice_id)))
          WHERE ((il.purchase_order_line_id = pol.id) AND (il.line_type = 'product'::text) AND (il.qty_base IS NOT NULL) AND (i.voided_at IS NULL) AND (i.status <> 'failed'::text))) iv ON (true));


--
-- Name: invoice_payments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.invoice_payments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    invoice_id uuid NOT NULL,
    amount numeric NOT NULL,
    paid_on date NOT NULL,
    method text NOT NULL,
    reference text,
    notes text,
    idempotency_key text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_email text,
    CONSTRAINT invoice_payments_amount_check CHECK (((amount <> (0)::numeric) AND ((amount >= ('-1000000'::integer)::numeric) AND (amount <= (1000000)::numeric)))),
    CONSTRAINT invoice_payments_method_check CHECK ((method = ANY (ARRAY['check'::text, 'ach'::text, 'card'::text, 'cash'::text, 'credit'::text, 'other'::text]))),
    CONSTRAINT invoice_payments_notes_check CHECK ((char_length(COALESCE(notes, ''::text)) <= 500)),
    CONSTRAINT invoice_payments_reference_check CHECK ((char_length(COALESCE(reference, ''::text)) <= 100))
);


--
-- Name: po_receipts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.po_receipts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    purchase_order_id uuid NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    received_by_email text,
    notes text,
    idempotency_key text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT po_receipts_notes_check CHECK (((notes IS NULL) OR (char_length(notes) <= 1000)))
);


--
-- Name: product_price_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.product_price_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    product_id uuid NOT NULL,
    vendor_id uuid NOT NULL,
    invoice_id uuid NOT NULL,
    invoice_line_id uuid NOT NULL,
    invoice_date date NOT NULL,
    vendor_item_code text,
    unit text NOT NULL,
    quantity numeric(12,3),
    unit_price numeric(12,4) NOT NULL,
    units_per_case integer NOT NULL,
    cost_per_each numeric(12,4) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    list_unit_price numeric(12,4),
    unit_discount numeric(12,4) DEFAULT 0 NOT NULL,
    allocated_discount numeric(12,4) DEFAULT 0 NOT NULL,
    net_unit_price numeric(12,4) NOT NULL,
    CONSTRAINT product_price_history_unit_check CHECK ((unit = ANY (ARRAY['case'::text, 'each'::text])))
);


--
-- Name: item_cost_per_base; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.item_cost_per_base WITH (security_invoker='true') AS
 SELECT DISTINCT ON (product_id) product_id,
    cost_per_base,
    source,
    cost_date
   FROM ( SELECT rl.product_id,
            rl.unit_cost AS cost_per_base,
            'receipt'::text AS source,
            r.received_at AS cost_date
           FROM (public.po_receipt_lines rl
             JOIN public.po_receipts r ON ((r.id = rl.receipt_id)))
          WHERE ((rl.unit_cost IS NOT NULL) AND (rl.condition <> 'damaged'::text) AND (rl.qty_base > (0)::numeric))
        UNION ALL
         SELECT ph.product_id,
            (COALESCE((ph.net_unit_price / (NULLIF(
                CASE
                    WHEN (ph.unit = 'case'::text) THEN GREATEST(COALESCE(ph.units_per_case, 1), 1)
                    ELSE 1
                END, 0))::numeric), ph.cost_per_each) / NULLIF(public._legacy_each_factor(ph.product_id, ph.units_per_case), (0)::numeric)),
            'invoice'::text,
            ((ph.invoice_date)::timestamp with time zone + '12:00:00'::interval)
           FROM public.product_price_history ph
          WHERE (ph.cost_per_each IS NOT NULL)) c
  WHERE (cost_per_base IS NOT NULL)
  ORDER BY product_id, cost_date DESC;


--
-- Name: item_storage_areas; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.item_storage_areas (
    product_id uuid NOT NULL,
    area_id uuid NOT NULL,
    shelf_order integer DEFAULT 0 NOT NULL,
    station_target_base numeric(14,4),
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT item_storage_areas_station_target_base_check CHECK (((station_target_base IS NULL) OR (station_target_base >= (0)::numeric)))
);


--
-- Name: item_units; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.item_units (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    product_id uuid NOT NULL,
    name text NOT NULL,
    factor numeric(14,4) NOT NULL,
    is_purchase_unit boolean DEFAULT false NOT NULL,
    is_count_unit boolean DEFAULT true NOT NULL,
    tare_weight numeric(12,4),
    full_weight numeric(12,4),
    weight_unit text,
    sort_order smallint DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT item_units_check CHECK ((((tare_weight IS NULL) AND (full_weight IS NULL)) OR (weight_unit IS NOT NULL))),
    CONSTRAINT item_units_factor_check CHECK ((factor > (0)::numeric)),
    CONSTRAINT item_units_full_weight_check CHECK (((full_weight IS NULL) OR (full_weight > (0)::numeric))),
    CONSTRAINT item_units_name_check CHECK (((char_length(TRIM(BOTH FROM name)) >= 1) AND (char_length(TRIM(BOTH FROM name)) <= 40))),
    CONSTRAINT item_units_tare_weight_check CHECK (((tare_weight IS NULL) OR (tare_weight >= (0)::numeric))),
    CONSTRAINT item_units_weight_unit_check CHECK ((weight_unit = ANY (ARRAY['g'::text, 'kg'::text, 'oz_wt'::text, 'lb'::text])))
);


--
-- Name: locations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.locations (
    id smallint NOT NULL,
    name text NOT NULL,
    slug text NOT NULL,
    address text,
    is_active boolean DEFAULT true NOT NULL,
    sort_order smallint DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    phone text,
    organization_id uuid DEFAULT public.default_organization_id() NOT NULL,
    timezone text DEFAULT 'America/New_York'::text NOT NULL,
    CONSTRAINT locations_address_len CHECK (((address IS NULL) OR (char_length(address) <= 300))),
    CONSTRAINT locations_name_check CHECK (((char_length(TRIM(BOTH FROM name)) >= 1) AND (char_length(TRIM(BOTH FROM name)) <= 120))),
    CONSTRAINT locations_phone_check CHECK (((phone IS NULL) OR (char_length(phone) <= 40)))
);


--
-- Name: locations_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.locations ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.locations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: order_import_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.order_import_lines (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    import_id uuid NOT NULL,
    line_no integer NOT NULL,
    vendor_item_code text,
    description text NOT NULL,
    quantity numeric,
    unit_label text,
    unit_id uuid,
    unit_price numeric,
    extended_price numeric,
    product_id uuid,
    match_source text,
    is_skipped boolean DEFAULT false NOT NULL,
    CONSTRAINT order_import_lines_description_check CHECK (((char_length(description) >= 1) AND (char_length(description) <= 300))),
    CONSTRAINT order_import_lines_extended_price_check CHECK (((extended_price IS NULL) OR (abs(extended_price) <= (1000000)::numeric))),
    CONSTRAINT order_import_lines_match_source_check CHECK (((match_source IS NULL) OR (match_source = ANY (ARRAY['code'::text, 'ai'::text, 'manual'::text])))),
    CONSTRAINT order_import_lines_quantity_check CHECK (((quantity IS NULL) OR ((quantity >= (0)::numeric) AND (quantity <= (100000)::numeric)))),
    CONSTRAINT order_import_lines_unit_label_check CHECK (((unit_label IS NULL) OR (unit_label = ANY (ARRAY['case'::text, 'each'::text])))),
    CONSTRAINT order_import_lines_unit_price_check CHECK (((unit_price IS NULL) OR (abs(unit_price) <= (100000)::numeric))),
    CONSTRAINT order_import_lines_vendor_item_code_check CHECK (((vendor_item_code IS NULL) OR (char_length(vendor_item_code) <= 60)))
);


--
-- Name: order_imports; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.order_imports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    vendor_id uuid NOT NULL,
    location_id smallint NOT NULL,
    status text DEFAULT 'uploading'::text NOT NULL,
    file_path text NOT NULL,
    file_name text NOT NULL,
    file_size integer,
    file_sha256 text,
    vendor_order_number text,
    order_date date,
    notes text,
    extraction jsonb,
    extraction_model text,
    extraction_error text,
    extracted_at timestamp with time zone,
    purchase_order_id uuid,
    uploaded_by_email text,
    imported_at timestamp with time zone,
    imported_by_email text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT order_imports_file_name_check CHECK ((char_length(file_name) <= 200)),
    CONSTRAINT order_imports_notes_check CHECK (((notes IS NULL) OR (char_length(notes) <= 2000))),
    CONSTRAINT order_imports_status_check CHECK ((status = ANY (ARRAY['uploading'::text, 'extracting'::text, 'needs_review'::text, 'failed'::text, 'imported'::text]))),
    CONSTRAINT order_imports_vendor_order_number_check CHECK (((vendor_order_number IS NULL) OR (char_length(vendor_order_number) <= 60)))
);


--
-- Name: organizations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.organizations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    slug text NOT NULL,
    timezone text DEFAULT 'America/New_York'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT organizations_name_check CHECK (((char_length(TRIM(BOTH FROM name)) >= 1) AND (char_length(TRIM(BOTH FROM name)) <= 120)))
);


--
-- Name: people; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.people (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid DEFAULT public.default_organization_id() NOT NULL,
    user_id uuid,
    first_name text,
    last_name text,
    display_name text,
    email text,
    phone text,
    status text DEFAULT 'active'::text NOT NULL,
    source text DEFAULT 'manual'::text NOT NULL,
    toast_employee_guid text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT people_display_name_check CHECK (((display_name IS NULL) OR (char_length(display_name) <= 120))),
    CONSTRAINT people_email_check CHECK (((email IS NULL) OR ((email = lower(email)) AND (char_length(email) <= 254)))),
    CONSTRAINT people_first_name_check CHECK (((first_name IS NULL) OR (char_length(first_name) <= 80))),
    CONSTRAINT people_last_name_check CHECK (((last_name IS NULL) OR (char_length(last_name) <= 80))),
    CONSTRAINT people_phone_check CHECK (((phone IS NULL) OR (char_length(phone) <= 40))),
    CONSTRAINT people_source_check CHECK ((source = ANY (ARRAY['manual'::text, 'toast'::text]))),
    CONSTRAINT people_status_check CHECK ((status = ANY (ARRAY['active'::text, 'suspended'::text, 'inactive'::text])))
);


--
-- Name: person_locations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.person_locations (
    person_id uuid NOT NULL,
    location_id smallint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: person_roles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.person_roles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    person_id uuid NOT NULL,
    role_key text NOT NULL,
    location_id smallint,
    source text DEFAULT 'manual'::text NOT NULL,
    granted_at timestamp with time zone DEFAULT now() NOT NULL,
    granted_by uuid,
    CONSTRAINT person_roles_source_check CHECK ((source = ANY (ARRAY['manual'::text, 'toast'::text])))
);


--
-- Name: product_locations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.product_locations (
    product_id uuid NOT NULL,
    location_id smallint NOT NULL,
    is_stocked boolean DEFAULT true NOT NULL,
    par_level integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    target_qty_base numeric(14,4),
    low_stock_threshold numeric(14,4),
    status text DEFAULT 'carry'::text NOT NULL,
    CONSTRAINT product_locations_low_stock_threshold_check CHECK (((low_stock_threshold IS NULL) OR (low_stock_threshold >= (0)::numeric))),
    CONSTRAINT product_locations_par_level_check CHECK (((par_level >= 0) AND (par_level <= 100000))),
    CONSTRAINT product_locations_status_check CHECK ((status = ANY (ARRAY['carry'::text, 'discontinue'::text]))),
    CONSTRAINT product_locations_target_qty_base_check CHECK (((target_qty_base IS NULL) OR (target_qty_base >= (0)::numeric)))
);


--
-- Name: product_vendor_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.product_vendor_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    product_id uuid NOT NULL,
    vendor_id uuid NOT NULL,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    ended_at timestamp with time zone
);


--
-- Name: products; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.products (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    sku text NOT NULL,
    brand text NOT NULL,
    name text NOT NULL,
    container_size text NOT NULL,
    units_per_case integer NOT NULL,
    vendor text NOT NULL,
    category text NOT NULL,
    status text DEFAULT 'carry'::text NOT NULL,
    notes text,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    vendor_id uuid NOT NULL,
    order_unit text DEFAULT 'case'::text NOT NULL,
    category_id smallint,
    subcategory_id integer,
    item_kind text DEFAULT 'consumable'::text NOT NULL,
    is_perishable boolean DEFAULT false NOT NULL,
    track_received_date boolean DEFAULT false NOT NULL,
    track_opened_date boolean DEFAULT false NOT NULL,
    track_expiry_date boolean DEFAULT false NOT NULL,
    shelf_life_days_after_receipt integer,
    shelf_life_days_after_opening integer,
    expiry_warning_days integer DEFAULT 2 NOT NULL,
    base_unit text DEFAULT 'each'::text NOT NULL,
    count_method text DEFAULT 'units'::text NOT NULL,
    count_frequency text,
    photo_path text,
    barcode text,
    default_unit_cost numeric(14,6),
    count_unit_id uuid,
    CONSTRAINT products_barcode_check CHECK (((barcode IS NULL) OR (barcode ~ '^[A-Za-z0-9-]{4,64}$'::text))),
    CONSTRAINT products_base_unit_check CHECK ((base_unit = ANY (ARRAY['each'::text, 'mL'::text, 'L'::text, 'fl_oz'::text, 'gal'::text, 'g'::text, 'kg'::text, 'oz_wt'::text, 'lb'::text]))),
    CONSTRAINT products_brand_check CHECK (((char_length(TRIM(BOTH FROM brand)) >= 1) AND (char_length(TRIM(BOTH FROM brand)) <= 120))),
    CONSTRAINT products_container_size_check CHECK (((char_length(TRIM(BOTH FROM container_size)) >= 1) AND (char_length(TRIM(BOTH FROM container_size)) <= 40))),
    CONSTRAINT products_count_frequency_check CHECK ((count_frequency = ANY (ARRAY['daily'::text, 'weekly'::text, 'monthly'::text]))),
    CONSTRAINT products_count_method_check CHECK ((count_method = ANY (ARRAY['units'::text, 'packs'::text, 'partial'::text, 'weight'::text, 'volume'::text, 'keg'::text]))),
    CONSTRAINT products_default_unit_cost_check CHECK (((default_unit_cost IS NULL) OR (default_unit_cost >= (0)::numeric))),
    CONSTRAINT products_expiry_warning_days_check CHECK (((expiry_warning_days >= 0) AND (expiry_warning_days <= 365))),
    CONSTRAINT products_item_kind_check CHECK ((item_kind = ANY (ARRAY['consumable'::text, 'reusable'::text]))),
    CONSTRAINT products_name_check CHECK (((char_length(TRIM(BOTH FROM name)) >= 1) AND (char_length(TRIM(BOTH FROM name)) <= 160))),
    CONSTRAINT products_notes_check CHECK (((notes IS NULL) OR (char_length(notes) <= 1000))),
    CONSTRAINT products_order_unit_check CHECK ((order_unit = ANY (ARRAY['case'::text, 'each'::text, 'either'::text]))),
    CONSTRAINT products_photo_path_check CHECK (((photo_path IS NULL) OR (char_length(photo_path) <= 300))),
    CONSTRAINT products_shelf_life_days_after_opening_check CHECK (((shelf_life_days_after_opening >= 0) AND (shelf_life_days_after_opening <= 3650))),
    CONSTRAINT products_shelf_life_days_after_receipt_check CHECK (((shelf_life_days_after_receipt >= 0) AND (shelf_life_days_after_receipt <= 3650))),
    CONSTRAINT products_sku_check CHECK ((sku ~ '^[A-Z0-9][A-Z0-9-]{1,39}$'::text)),
    CONSTRAINT products_status_check CHECK ((status = ANY (ARRAY['carry'::text, 'discontinue'::text]))),
    CONSTRAINT products_units_per_case_check CHECK (((units_per_case >= 1) AND (units_per_case <= 1000))),
    CONSTRAINT products_vendor_check CHECK (((char_length(TRIM(BOTH FROM vendor)) >= 1) AND (char_length(TRIM(BOTH FROM vendor)) <= 120)))
);


--
-- Name: purchase_orders_order_number_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.purchase_orders ALTER COLUMN order_number ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.purchase_orders_order_number_seq
    START WITH 1001
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: routine_assignments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.routine_assignments (
    routine_id uuid NOT NULL,
    due_on date NOT NULL,
    user_id uuid NOT NULL,
    created_by uuid DEFAULT auth.uid(),
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: routine_check_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.routine_check_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    run_id uuid NOT NULL,
    product_id uuid NOT NULL,
    area_id uuid,
    status text NOT NULL,
    notes text,
    checked_by_email text,
    checked_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT routine_check_items_notes_check CHECK (((notes IS NULL) OR (char_length(notes) <= 500))),
    CONSTRAINT routine_check_items_status_check CHECK ((status = ANY (ARRAY['ok'::text, 'low'::text, 'out'::text, 'issue'::text])))
);


--
-- Name: staff_permissions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_permissions (
    key text NOT NULL,
    label text NOT NULL,
    description text NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL
);


--
-- Name: staff_role_permissions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_role_permissions (
    role_key text NOT NULL,
    permission_key text NOT NULL
);


--
-- Name: staff_roles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_roles (
    key text NOT NULL,
    name text NOT NULL,
    description text NOT NULL,
    grants_all boolean DEFAULT false NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    organization_id uuid DEFAULT public.default_organization_id() NOT NULL,
    source text DEFAULT 'system'::text NOT NULL,
    is_archived boolean DEFAULT false NOT NULL,
    needs_review boolean DEFAULT false NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT staff_roles_source_check CHECK ((source = ANY (ARRAY['system'::text, 'toast'::text])))
);


--
-- Name: stock_movements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.stock_movements (
    id bigint NOT NULL,
    group_id uuid DEFAULT gen_random_uuid() NOT NULL,
    product_id uuid NOT NULL,
    location_id smallint NOT NULL,
    area_id uuid,
    lot_id uuid,
    condition text DEFAULT 'usable'::text NOT NULL,
    qty_base numeric(14,4) NOT NULL,
    movement_type text NOT NULL,
    reason text,
    notes text,
    unit_cost numeric(14,6),
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    user_id uuid DEFAULT auth.uid(),
    user_email text,
    count_id uuid,
    purchase_order_id uuid,
    purchase_order_line_id uuid,
    receipt_id uuid,
    idempotency_key text,
    CONSTRAINT stock_movements_condition_check CHECK ((condition = ANY (ARRAY['usable'::text, 'damaged'::text, 'expired'::text, 'quarantined'::text, 'retired'::text]))),
    CONSTRAINT stock_movements_movement_type_check CHECK ((movement_type = ANY (ARRAY['opening'::text, 'receipt'::text, 'supplier_return'::text, 'consumption'::text, 'waste'::text, 'spoilage'::text, 'spill'::text, 'breakage'::text, 'loss'::text, 'retirement'::text, 'transfer_out'::text, 'transfer_in'::text, 'condition_out'::text, 'condition_in'::text, 'count_adjustment'::text, 'correction'::text]))),
    CONSTRAINT stock_movements_notes_check CHECK (((notes IS NULL) OR (char_length(notes) <= 1000))),
    CONSTRAINT stock_movements_qty_base_check CHECK ((qty_base <> (0)::numeric)),
    CONSTRAINT stock_movements_reason_check CHECK (((reason IS NULL) OR (char_length(reason) <= 120))),
    CONSTRAINT stock_movements_receipt_requires_receipt CHECK (((movement_type <> 'receipt'::text) OR (receipt_id IS NOT NULL) OR (idempotency_key ~~ 'legacy-receipt:%'::text)))
);


--
-- Name: stock_balances; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.stock_balances WITH (security_invoker='true') AS
 SELECT product_id,
    location_id,
    area_id,
    lot_id,
    condition,
    sum(qty_base) AS qty_base,
    max(occurred_at) AS last_movement_at
   FROM public.stock_movements
  GROUP BY product_id, location_id, area_id, lot_id, condition
 HAVING (sum(qty_base) <> (0)::numeric);


--
-- Name: stock_lots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.stock_lots (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    product_id uuid NOT NULL,
    location_id smallint NOT NULL,
    received_on date,
    opened_on date,
    expires_on date,
    notes text,
    created_by_email text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT stock_lots_notes_check CHECK (((notes IS NULL) OR (char_length(notes) <= 500)))
);


--
-- Name: stock_movements_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.stock_movements ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.stock_movements_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: storage_areas; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.storage_areas (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    location_id smallint NOT NULL,
    name text NOT NULL,
    area_type text DEFAULT 'storage'::text NOT NULL,
    sort_order smallint DEFAULT 0 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT storage_areas_area_type_check CHECK ((area_type = ANY (ARRAY['bar'::text, 'kitchen'::text, 'walk_in'::text, 'freezer'::text, 'dry'::text, 'cleaning'::text, 'service_station'::text, 'storage'::text]))),
    CONSTRAINT storage_areas_name_check CHECK (((char_length(TRIM(BOTH FROM name)) >= 1) AND (char_length(TRIM(BOTH FROM name)) <= 60)))
);


--
-- Name: vendor_contacts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.vendor_contacts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    vendor_id uuid NOT NULL,
    name text NOT NULL,
    phone text,
    email text,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT vendor_contacts_email_check CHECK (((email IS NULL) OR ((char_length(email) <= 254) AND (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'::text)))),
    CONSTRAINT vendor_contacts_name_check CHECK (((char_length(TRIM(BOTH FROM name)) >= 1) AND (char_length(TRIM(BOTH FROM name)) <= 120))),
    CONSTRAINT vendor_contacts_phone_check CHECK (((phone IS NULL) OR (char_length(phone) <= 40)))
);


--
-- Name: vendor_credential_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.vendor_credential_events (
    id bigint NOT NULL,
    vendor_id uuid NOT NULL,
    action text NOT NULL,
    actor text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT vendor_credential_events_action_check CHECK ((action = ANY (ARRAY['set'::text, 'reveal'::text, 'clear'::text])))
);


--
-- Name: vendor_credential_events_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.vendor_credential_events ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.vendor_credential_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: vendor_ordering_credentials; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.vendor_ordering_credentials (
    vendor_id uuid NOT NULL,
    secret_id uuid NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by text
);


--
-- Name: vendor_products; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.vendor_products (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    product_id uuid NOT NULL,
    vendor_id uuid NOT NULL,
    vendor_item_code text,
    vendor_description text,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    purchase_unit_id uuid,
    min_order_qty numeric(12,2),
    lead_time_days integer,
    is_preferred boolean DEFAULT false NOT NULL,
    unit_cost numeric(14,4),
    CONSTRAINT vendor_products_lead_time_days_check CHECK (((lead_time_days IS NULL) OR ((lead_time_days >= 0) AND (lead_time_days <= 365)))),
    CONSTRAINT vendor_products_min_order_qty_check CHECK (((min_order_qty IS NULL) OR (min_order_qty > (0)::numeric))),
    CONSTRAINT vendor_products_notes_check CHECK (((notes IS NULL) OR (length(notes) <= 500))),
    CONSTRAINT vendor_products_unit_cost_check CHECK (((unit_cost IS NULL) OR (unit_cost >= (0)::numeric))),
    CONSTRAINT vendor_products_vendor_description_check CHECK (((vendor_description IS NULL) OR (length(vendor_description) <= 200))),
    CONSTRAINT vendor_products_vendor_item_code_check CHECK (((vendor_item_code IS NULL) OR ((length(vendor_item_code) >= 1) AND (length(vendor_item_code) <= 60))))
);


--
-- Name: vendors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.vendors (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    code text NOT NULL,
    ordering_url text,
    account_number text,
    address text,
    ordering_notes text,
    notes text,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    ordering_method text,
    online_account_type text,
    CONSTRAINT vendors_account_number_check CHECK (((account_number IS NULL) OR (char_length(account_number) <= 80))),
    CONSTRAINT vendors_account_type_online CHECK (((online_account_type IS NULL) OR (ordering_method = 'online'::text))),
    CONSTRAINT vendors_address_check CHECK (((address IS NULL) OR (char_length(address) <= 500))),
    CONSTRAINT vendors_code_check CHECK ((code ~ '^[A-Z0-9]{2}$'::text)),
    CONSTRAINT vendors_name_check CHECK (((char_length(TRIM(BOTH FROM name)) >= 1) AND (char_length(TRIM(BOTH FROM name)) <= 120))),
    CONSTRAINT vendors_notes_check CHECK (((notes IS NULL) OR (char_length(notes) <= 2000))),
    CONSTRAINT vendors_online_account_type_check CHECK ((online_account_type = ANY (ARRAY['shared'::text, 'individual'::text]))),
    CONSTRAINT vendors_ordering_method_check CHECK ((ordering_method = ANY (ARRAY['online'::text, 'email'::text, 'text'::text]))),
    CONSTRAINT vendors_ordering_notes_check CHECK (((ordering_notes IS NULL) OR (char_length(ordering_notes) <= 1000))),
    CONSTRAINT vendors_website_check CHECK (((ordering_url IS NULL) OR (char_length(ordering_url) <= 300)))
);


--
-- Name: admin_user_roles admin_user_roles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_user_roles
    ADD CONSTRAINT admin_user_roles_pkey PRIMARY KEY (user_id, role_key);


--
-- Name: admin_users admin_users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_users
    ADD CONSTRAINT admin_users_pkey PRIMARY KEY (user_id);


--
-- Name: artist_genres artist_genres_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.artist_genres
    ADD CONSTRAINT artist_genres_pkey PRIMARY KEY (artist_id, genre_id);


--
-- Name: artists artists_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.artists
    ADD CONSTRAINT artists_pkey PRIMARY KEY (id);


--
-- Name: artists artists_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.artists
    ADD CONSTRAINT artists_slug_key UNIQUE (slug);


--
-- Name: audit_log audit_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_log
    ADD CONSTRAINT audit_log_pkey PRIMARY KEY (id);


--
-- Name: count_routines count_routines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.count_routines
    ADD CONSTRAINT count_routines_pkey PRIMARY KEY (id);


--
-- Name: event_artists event_artists_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_artists
    ADD CONSTRAINT event_artists_pkey PRIMARY KEY (event_id, artist_id);


--
-- Name: event_occurrence_overrides event_occurrence_overrides_event_id_occurrence_date_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_occurrence_overrides
    ADD CONSTRAINT event_occurrence_overrides_event_id_occurrence_date_key UNIQUE (event_id, occurrence_date);


--
-- Name: event_occurrence_overrides event_occurrence_overrides_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_occurrence_overrides
    ADD CONSTRAINT event_occurrence_overrides_pkey PRIMARY KEY (id);


--
-- Name: event_types event_types_color_hex_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_types
    ADD CONSTRAINT event_types_color_hex_key UNIQUE (color_hex);


--
-- Name: event_types event_types_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_types
    ADD CONSTRAINT event_types_name_key UNIQUE (name);


--
-- Name: event_types event_types_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_types
    ADD CONSTRAINT event_types_pkey PRIMARY KEY (id);


--
-- Name: event_types event_types_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_types
    ADD CONSTRAINT event_types_slug_key UNIQUE (slug);


--
-- Name: events events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.events
    ADD CONSTRAINT events_pkey PRIMARY KEY (id);


--
-- Name: genres genres_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.genres
    ADD CONSTRAINT genres_name_key UNIQUE (name);


--
-- Name: genres genres_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.genres
    ADD CONSTRAINT genres_pkey PRIMARY KEY (id);


--
-- Name: genres genres_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.genres
    ADD CONSTRAINT genres_slug_key UNIQUE (slug);


--
-- Name: inventory_categories inventory_categories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_categories
    ADD CONSTRAINT inventory_categories_pkey PRIMARY KEY (id);


--
-- Name: inventory_categories inventory_categories_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_categories
    ADD CONSTRAINT inventory_categories_slug_key UNIQUE (slug);


--
-- Name: inventory_count_entries inventory_count_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_count_entries
    ADD CONSTRAINT inventory_count_entries_pkey PRIMARY KEY (id);


--
-- Name: inventory_count_lines inventory_count_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_count_lines
    ADD CONSTRAINT inventory_count_lines_pkey PRIMARY KEY (id);


--
-- Name: inventory_counts inventory_counts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_counts
    ADD CONSTRAINT inventory_counts_pkey PRIMARY KEY (id);


--
-- Name: inventory_settings inventory_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_settings
    ADD CONSTRAINT inventory_settings_pkey PRIMARY KEY (id);


--
-- Name: inventory_subcategories inventory_subcategories_category_id_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_subcategories
    ADD CONSTRAINT inventory_subcategories_category_id_name_key UNIQUE (category_id, name);


--
-- Name: inventory_subcategories inventory_subcategories_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_subcategories
    ADD CONSTRAINT inventory_subcategories_code_key UNIQUE (code);


--
-- Name: inventory_subcategories inventory_subcategories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_subcategories
    ADD CONSTRAINT inventory_subcategories_pkey PRIMARY KEY (id);


--
-- Name: invoice_files invoice_files_path_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_files
    ADD CONSTRAINT invoice_files_path_key UNIQUE (path);


--
-- Name: invoice_files invoice_files_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_files
    ADD CONSTRAINT invoice_files_pkey PRIMARY KEY (id);


--
-- Name: invoice_flags invoice_flags_invoice_id_fingerprint_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_flags
    ADD CONSTRAINT invoice_flags_invoice_id_fingerprint_key UNIQUE (invoice_id, fingerprint);


--
-- Name: invoice_flags invoice_flags_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_flags
    ADD CONSTRAINT invoice_flags_pkey PRIMARY KEY (id);


--
-- Name: invoice_lines invoice_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_lines
    ADD CONSTRAINT invoice_lines_pkey PRIMARY KEY (id);


--
-- Name: invoice_payments invoice_payments_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_payments
    ADD CONSTRAINT invoice_payments_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: invoice_payments invoice_payments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_payments
    ADD CONSTRAINT invoice_payments_pkey PRIMARY KEY (id);


--
-- Name: invoice_purchase_orders invoice_purchase_orders_invoice_id_purchase_order_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_purchase_orders
    ADD CONSTRAINT invoice_purchase_orders_invoice_id_purchase_order_id_key UNIQUE (invoice_id, purchase_order_id);


--
-- Name: invoice_purchase_orders invoice_purchase_orders_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_purchase_orders
    ADD CONSTRAINT invoice_purchase_orders_pkey PRIMARY KEY (id);


--
-- Name: invoices invoices_discounts_nonnegative; Type: CHECK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE public.invoices
    ADD CONSTRAINT invoices_discounts_nonnegative CHECK (((discounts IS NULL) OR (discounts >= (0)::numeric))) NOT VALID;


--
-- Name: invoices invoices_file_path_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT invoices_file_path_key UNIQUE (file_path);


--
-- Name: invoices invoices_file_sha256_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT invoices_file_sha256_key UNIQUE (file_sha256);


--
-- Name: invoices invoices_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT invoices_pkey PRIMARY KEY (id);


--
-- Name: item_storage_areas item_storage_areas_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.item_storage_areas
    ADD CONSTRAINT item_storage_areas_pkey PRIMARY KEY (product_id, area_id);


--
-- Name: item_units item_units_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.item_units
    ADD CONSTRAINT item_units_pkey PRIMARY KEY (id);


--
-- Name: item_units item_units_product_id_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.item_units
    ADD CONSTRAINT item_units_product_id_name_key UNIQUE (product_id, name);


--
-- Name: locations locations_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.locations
    ADD CONSTRAINT locations_name_key UNIQUE (name);


--
-- Name: locations locations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.locations
    ADD CONSTRAINT locations_pkey PRIMARY KEY (id);


--
-- Name: locations locations_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.locations
    ADD CONSTRAINT locations_slug_key UNIQUE (slug);


--
-- Name: order_import_lines order_import_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_import_lines
    ADD CONSTRAINT order_import_lines_pkey PRIMARY KEY (id);


--
-- Name: order_imports order_imports_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_imports
    ADD CONSTRAINT order_imports_pkey PRIMARY KEY (id);


--
-- Name: organizations organizations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.organizations
    ADD CONSTRAINT organizations_pkey PRIMARY KEY (id);


--
-- Name: organizations organizations_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.organizations
    ADD CONSTRAINT organizations_slug_key UNIQUE (slug);


--
-- Name: people people_organization_id_toast_employee_guid_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people
    ADD CONSTRAINT people_organization_id_toast_employee_guid_key UNIQUE (organization_id, toast_employee_guid);


--
-- Name: people people_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people
    ADD CONSTRAINT people_pkey PRIMARY KEY (id);


--
-- Name: people people_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people
    ADD CONSTRAINT people_user_id_key UNIQUE (user_id);


--
-- Name: person_locations person_locations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.person_locations
    ADD CONSTRAINT person_locations_pkey PRIMARY KEY (person_id, location_id);


--
-- Name: person_roles person_roles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.person_roles
    ADD CONSTRAINT person_roles_pkey PRIMARY KEY (id);


--
-- Name: po_receipt_lines po_receipt_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.po_receipt_lines
    ADD CONSTRAINT po_receipt_lines_pkey PRIMARY KEY (id);


--
-- Name: po_receipts po_receipts_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.po_receipts
    ADD CONSTRAINT po_receipts_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: po_receipts po_receipts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.po_receipts
    ADD CONSTRAINT po_receipts_pkey PRIMARY KEY (id);


--
-- Name: product_locations product_locations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_locations
    ADD CONSTRAINT product_locations_pkey PRIMARY KEY (product_id, location_id);


--
-- Name: product_price_history product_price_history_invoice_line_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_price_history
    ADD CONSTRAINT product_price_history_invoice_line_id_key UNIQUE (invoice_line_id);


--
-- Name: product_price_history product_price_history_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_price_history
    ADD CONSTRAINT product_price_history_pkey PRIMARY KEY (id);


--
-- Name: product_vendor_history product_vendor_history_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_vendor_history
    ADD CONSTRAINT product_vendor_history_pkey PRIMARY KEY (id);


--
-- Name: products products_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_pkey PRIMARY KEY (id);


--
-- Name: products products_sku_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_sku_key UNIQUE (sku);


--
-- Name: purchase_order_lines purchase_order_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_order_lines
    ADD CONSTRAINT purchase_order_lines_pkey PRIMARY KEY (id);


--
-- Name: purchase_order_lines purchase_order_lines_purchase_order_id_product_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_order_lines
    ADD CONSTRAINT purchase_order_lines_purchase_order_id_product_id_key UNIQUE (purchase_order_id, product_id);


--
-- Name: purchase_orders purchase_orders_inventory_count_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_orders
    ADD CONSTRAINT purchase_orders_inventory_count_id_key UNIQUE (inventory_count_id);


--
-- Name: purchase_orders purchase_orders_order_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_orders
    ADD CONSTRAINT purchase_orders_order_number_key UNIQUE (order_number);


--
-- Name: purchase_orders purchase_orders_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_orders
    ADD CONSTRAINT purchase_orders_pkey PRIMARY KEY (id);


--
-- Name: routine_assignments routine_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.routine_assignments
    ADD CONSTRAINT routine_assignments_pkey PRIMARY KEY (routine_id, due_on);


--
-- Name: routine_check_items routine_check_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.routine_check_items
    ADD CONSTRAINT routine_check_items_pkey PRIMARY KEY (id);


--
-- Name: routine_runs routine_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.routine_runs
    ADD CONSTRAINT routine_runs_pkey PRIMARY KEY (id);


--
-- Name: routine_runs routine_runs_routine_id_due_on_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.routine_runs
    ADD CONSTRAINT routine_runs_routine_id_due_on_key UNIQUE (routine_id, due_on);


--
-- Name: staff_permissions staff_permissions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_permissions
    ADD CONSTRAINT staff_permissions_pkey PRIMARY KEY (key);


--
-- Name: staff_role_permissions staff_role_permissions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_role_permissions
    ADD CONSTRAINT staff_role_permissions_pkey PRIMARY KEY (role_key, permission_key);


--
-- Name: staff_roles staff_roles_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_roles
    ADD CONSTRAINT staff_roles_name_key UNIQUE (name);


--
-- Name: staff_roles staff_roles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_roles
    ADD CONSTRAINT staff_roles_pkey PRIMARY KEY (key);


--
-- Name: stock_lots stock_lots_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_lots
    ADD CONSTRAINT stock_lots_pkey PRIMARY KEY (id);


--
-- Name: stock_movements stock_movements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_movements
    ADD CONSTRAINT stock_movements_pkey PRIMARY KEY (id);


--
-- Name: stock_movements stock_movements_receipt_needs_receipt; Type: CHECK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE public.stock_movements
    ADD CONSTRAINT stock_movements_receipt_needs_receipt CHECK (((movement_type <> 'receipt'::text) OR (receipt_id IS NOT NULL))) NOT VALID;


--
-- Name: storage_areas storage_areas_location_id_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.storage_areas
    ADD CONSTRAINT storage_areas_location_id_name_key UNIQUE (location_id, name);


--
-- Name: storage_areas storage_areas_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.storage_areas
    ADD CONSTRAINT storage_areas_pkey PRIMARY KEY (id);


--
-- Name: vendor_contacts vendor_contacts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vendor_contacts
    ADD CONSTRAINT vendor_contacts_pkey PRIMARY KEY (id);


--
-- Name: vendor_credential_events vendor_credential_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vendor_credential_events
    ADD CONSTRAINT vendor_credential_events_pkey PRIMARY KEY (id);


--
-- Name: vendor_ordering_credentials vendor_ordering_credentials_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vendor_ordering_credentials
    ADD CONSTRAINT vendor_ordering_credentials_pkey PRIMARY KEY (vendor_id);


--
-- Name: vendor_products vendor_products_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vendor_products
    ADD CONSTRAINT vendor_products_pkey PRIMARY KEY (id);


--
-- Name: vendor_products vendor_products_product_id_vendor_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vendor_products
    ADD CONSTRAINT vendor_products_product_id_vendor_id_key UNIQUE (product_id, vendor_id);


--
-- Name: vendors vendors_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vendors
    ADD CONSTRAINT vendors_code_key UNIQUE (code);


--
-- Name: vendors vendors_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vendors
    ADD CONSTRAINT vendors_name_key UNIQUE (name);


--
-- Name: vendors vendors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vendors
    ADD CONSTRAINT vendors_pkey PRIMARY KEY (id);


--
-- Name: artist_genres_genre_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX artist_genres_genre_id_idx ON public.artist_genres USING btree (genre_id);


--
-- Name: audit_log_actor_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX audit_log_actor_idx ON public.audit_log USING btree (actor_id, occurred_at DESC);


--
-- Name: audit_log_occurred_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX audit_log_occurred_idx ON public.audit_log USING btree (occurred_at DESC);


--
-- Name: audit_log_record_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX audit_log_record_idx ON public.audit_log USING btree (table_name, record_id, occurred_at DESC);


--
-- Name: event_artists_artist_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX event_artists_artist_id_idx ON public.event_artists USING btree (artist_id);


--
-- Name: event_overrides_event_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX event_overrides_event_idx ON public.event_occurrence_overrides USING btree (event_id, occurrence_date);


--
-- Name: events_end_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX events_end_date_idx ON public.events USING btree (end_date);


--
-- Name: events_event_type_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX events_event_type_id_idx ON public.events USING btree (event_type_id);


--
-- Name: events_occurrence_type_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX events_occurrence_type_idx ON public.events USING btree (occurrence_type);


--
-- Name: events_published_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX events_published_date_idx ON public.events USING btree (start_date) WHERE is_published;


--
-- Name: events_start_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX events_start_date_idx ON public.events USING btree (start_date);


--
-- Name: inventory_count_entries_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX inventory_count_entries_key ON public.inventory_count_entries USING btree (count_id, product_id, COALESCE(area_id, '00000000-0000-0000-0000-000000000000'::uuid));


--
-- Name: inventory_count_lines_count_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX inventory_count_lines_count_idx ON public.inventory_count_lines USING btree (count_id, sort_order);


--
-- Name: inventory_count_lines_count_product_area_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX inventory_count_lines_count_product_area_key ON public.inventory_count_lines USING btree (count_id, product_id, COALESCE(area_id, '00000000-0000-0000-0000-000000000000'::uuid));


--
-- Name: inventory_count_lines_product_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX inventory_count_lines_product_idx ON public.inventory_count_lines USING btree (product_id);


--
-- Name: inventory_counts_location_submitted_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX inventory_counts_location_submitted_idx ON public.inventory_counts USING btree (location_id, submitted_at DESC);


--
-- Name: inventory_counts_one_draft_per_location; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX inventory_counts_one_draft_per_location ON public.inventory_counts USING btree (location_id) WHERE (status = 'draft'::text);


--
-- Name: invoice_files_invoice_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX invoice_files_invoice_idx ON public.invoice_files USING btree (invoice_id, page_order);


--
-- Name: invoice_files_sha_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX invoice_files_sha_idx ON public.invoice_files USING btree (sha256) WHERE (sha256 IS NOT NULL);


--
-- Name: invoice_lines_invoice_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX invoice_lines_invoice_idx ON public.invoice_lines USING btree (invoice_id, line_no);


--
-- Name: invoice_lines_product_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX invoice_lines_product_idx ON public.invoice_lines USING btree (product_id);


--
-- Name: invoice_payments_invoice_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX invoice_payments_invoice_idx ON public.invoice_payments USING btree (invoice_id);


--
-- Name: invoice_purchase_orders_po_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX invoice_purchase_orders_po_idx ON public.invoice_purchase_orders USING btree (purchase_order_id);


--
-- Name: invoices_po_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX invoices_po_idx ON public.invoices USING btree (purchase_order_id);


--
-- Name: invoices_vendor_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX invoices_vendor_idx ON public.invoices USING btree (vendor_id, invoice_date DESC);


--
-- Name: invoices_vendor_norm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX invoices_vendor_norm_idx ON public.invoices USING btree (vendor_id, invoice_number_norm);


--
-- Name: order_import_lines_import_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX order_import_lines_import_idx ON public.order_import_lines USING btree (import_id, line_no);


--
-- Name: order_imports_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX order_imports_created_idx ON public.order_imports USING btree (created_at DESC);


--
-- Name: people_org_email_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX people_org_email_idx ON public.people USING btree (organization_id, email);


--
-- Name: person_roles_role_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX person_roles_role_idx ON public.person_roles USING btree (role_key);


--
-- Name: person_roles_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX person_roles_unique ON public.person_roles USING btree (person_id, role_key, COALESCE(location_id, (0)::smallint));


--
-- Name: po_receipt_lines_line_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX po_receipt_lines_line_idx ON public.po_receipt_lines USING btree (purchase_order_line_id);


--
-- Name: product_price_history_product_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX product_price_history_product_idx ON public.product_price_history USING btree (product_id, vendor_id, invoice_date DESC);


--
-- Name: product_vendor_history_open_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX product_vendor_history_open_idx ON public.product_vendor_history USING btree (product_id) WHERE (ended_at IS NULL);


--
-- Name: product_vendor_history_vendor_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX product_vendor_history_vendor_idx ON public.product_vendor_history USING btree (vendor_id);


--
-- Name: products_barcode_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX products_barcode_key ON public.products USING btree (barcode) WHERE (barcode IS NOT NULL);


--
-- Name: products_category_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX products_category_idx ON public.products USING btree (category_id);


--
-- Name: products_vendor_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX products_vendor_id_idx ON public.products USING btree (vendor_id);


--
-- Name: purchase_order_lines_product_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX purchase_order_lines_product_idx ON public.purchase_order_lines USING btree (product_id);


--
-- Name: purchase_order_lines_vendor_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX purchase_order_lines_vendor_id_idx ON public.purchase_order_lines USING btree (vendor_id);


--
-- Name: purchase_orders_location_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX purchase_orders_location_status_idx ON public.purchase_orders USING btree (location_id, status);


--
-- Name: routine_check_items_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX routine_check_items_key ON public.routine_check_items USING btree (run_id, product_id, COALESCE(area_id, '00000000-0000-0000-0000-000000000000'::uuid));


--
-- Name: routine_runs_assignee_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX routine_runs_assignee_idx ON public.routine_runs USING btree (assignee_id) WHERE (completed_at IS NULL);


--
-- Name: stock_lots_product_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX stock_lots_product_idx ON public.stock_lots USING btree (product_id, location_id);


--
-- Name: stock_movements_idem_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX stock_movements_idem_key ON public.stock_movements USING btree (idempotency_key, product_id, location_id, COALESCE(area_id, '00000000-0000-0000-0000-000000000000'::uuid), condition, movement_type) WHERE (idempotency_key IS NOT NULL);


--
-- Name: stock_movements_product_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX stock_movements_product_idx ON public.stock_movements USING btree (product_id, location_id, occurred_at);


--
-- Name: stock_movements_type_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX stock_movements_type_idx ON public.stock_movements USING btree (movement_type, occurred_at DESC);


--
-- Name: vendor_contacts_vendor_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX vendor_contacts_vendor_idx ON public.vendor_contacts USING btree (vendor_id, sort_order);


--
-- Name: vendor_credential_events_vendor_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX vendor_credential_events_vendor_idx ON public.vendor_credential_events USING btree (vendor_id, created_at DESC);


--
-- Name: vendor_products_vendor_code_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX vendor_products_vendor_code_key ON public.vendor_products USING btree (vendor_id, upper(vendor_item_code)) WHERE (vendor_item_code IS NOT NULL);


--
-- Name: artists artists_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER artists_set_updated_at BEFORE UPDATE ON public.artists FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: admin_user_roles audit_admin_user_roles; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_admin_user_roles AFTER INSERT OR DELETE OR UPDATE ON public.admin_user_roles FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('user_id,role_key');


--
-- Name: admin_users audit_admin_users; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_admin_users AFTER INSERT OR DELETE OR UPDATE ON public.admin_users FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('user_id');


--
-- Name: artist_genres audit_artist_genres; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_artist_genres AFTER INSERT OR DELETE OR UPDATE ON public.artist_genres FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('artist_id,genre_id');


--
-- Name: artists audit_artists; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_artists AFTER INSERT OR DELETE OR UPDATE ON public.artists FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('id');


--
-- Name: count_routines audit_count_routines; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_count_routines AFTER INSERT OR DELETE OR UPDATE ON public.count_routines FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('id');


--
-- Name: event_artists audit_event_artists; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_event_artists AFTER INSERT OR DELETE OR UPDATE ON public.event_artists FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('event_id,artist_id');


--
-- Name: event_occurrence_overrides audit_event_occurrence_overrides; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_event_occurrence_overrides AFTER INSERT OR DELETE OR UPDATE ON public.event_occurrence_overrides FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('id');


--
-- Name: event_types audit_event_types; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_event_types AFTER INSERT OR DELETE OR UPDATE ON public.event_types FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('id');


--
-- Name: events audit_events; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_events AFTER INSERT OR DELETE OR UPDATE ON public.events FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('id');


--
-- Name: genres audit_genres; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_genres AFTER INSERT OR DELETE OR UPDATE ON public.genres FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('id');


--
-- Name: inventory_categories audit_inventory_categories; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_inventory_categories AFTER INSERT OR DELETE OR UPDATE ON public.inventory_categories FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('id');


--
-- Name: inventory_count_entries audit_inventory_count_entries; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_inventory_count_entries AFTER INSERT OR DELETE OR UPDATE ON public.inventory_count_entries FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('id');


--
-- Name: inventory_count_lines audit_inventory_count_lines; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_inventory_count_lines AFTER DELETE OR UPDATE ON public.inventory_count_lines FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('id');


--
-- Name: inventory_counts audit_inventory_counts; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_inventory_counts AFTER INSERT OR DELETE OR UPDATE ON public.inventory_counts FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('id');


--
-- Name: inventory_settings audit_inventory_settings; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_inventory_settings AFTER INSERT OR DELETE OR UPDATE ON public.inventory_settings FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('id');


--
-- Name: inventory_subcategories audit_inventory_subcategories; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_inventory_subcategories AFTER INSERT OR DELETE OR UPDATE ON public.inventory_subcategories FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('id');


--
-- Name: invoice_files audit_invoice_files; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_invoice_files AFTER INSERT OR DELETE OR UPDATE ON public.invoice_files FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('id');


--
-- Name: invoice_flags audit_invoice_flags; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_invoice_flags AFTER INSERT OR DELETE OR UPDATE ON public.invoice_flags FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('id');


--
-- Name: invoice_payments audit_invoice_payments; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_invoice_payments AFTER INSERT OR DELETE OR UPDATE ON public.invoice_payments FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('id');


--
-- Name: invoice_purchase_orders audit_invoice_purchase_orders; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_invoice_purchase_orders AFTER INSERT OR DELETE OR UPDATE ON public.invoice_purchase_orders FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('id');


--
-- Name: item_storage_areas audit_item_storage_areas; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_item_storage_areas AFTER INSERT OR DELETE OR UPDATE ON public.item_storage_areas FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('product_id,area_id');


--
-- Name: item_units audit_item_units; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_item_units AFTER INSERT OR DELETE OR UPDATE ON public.item_units FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('id');


--
-- Name: locations audit_locations; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_locations AFTER INSERT OR DELETE OR UPDATE ON public.locations FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('id');


--
-- Name: organizations audit_organizations; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_organizations AFTER INSERT OR DELETE OR UPDATE ON public.organizations FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('id');


--
-- Name: people audit_people; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_people AFTER INSERT OR DELETE OR UPDATE ON public.people FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('id');


--
-- Name: person_locations audit_person_locations; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_person_locations AFTER INSERT OR DELETE OR UPDATE ON public.person_locations FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('person_id,location_id');


--
-- Name: person_roles audit_person_roles; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_person_roles AFTER INSERT OR DELETE OR UPDATE ON public.person_roles FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('id');


--
-- Name: po_receipt_lines audit_po_receipt_lines; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_po_receipt_lines AFTER INSERT OR DELETE OR UPDATE ON public.po_receipt_lines FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('id');


--
-- Name: po_receipts audit_po_receipts; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_po_receipts AFTER INSERT OR DELETE OR UPDATE ON public.po_receipts FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('id');


--
-- Name: product_locations audit_product_locations; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_product_locations AFTER INSERT OR DELETE OR UPDATE ON public.product_locations FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('product_id,location_id');


--
-- Name: products audit_products; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_products AFTER INSERT OR DELETE OR UPDATE ON public.products FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('id');


--
-- Name: purchase_order_lines audit_purchase_order_lines; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_purchase_order_lines AFTER INSERT OR DELETE OR UPDATE ON public.purchase_order_lines FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('id');


--
-- Name: purchase_orders audit_purchase_orders; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_purchase_orders AFTER INSERT OR DELETE OR UPDATE ON public.purchase_orders FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('id');


--
-- Name: routine_check_items audit_routine_check_items; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_routine_check_items AFTER INSERT OR DELETE OR UPDATE ON public.routine_check_items FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('id');


--
-- Name: routine_runs audit_routine_runs; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_routine_runs AFTER INSERT OR DELETE OR UPDATE ON public.routine_runs FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('id');


--
-- Name: staff_role_permissions audit_staff_role_permissions; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_staff_role_permissions AFTER INSERT OR DELETE OR UPDATE ON public.staff_role_permissions FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('role_key,permission_key');


--
-- Name: staff_roles audit_staff_roles; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_staff_roles AFTER INSERT OR DELETE OR UPDATE ON public.staff_roles FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('key');


--
-- Name: stock_lots audit_stock_lots; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_stock_lots AFTER INSERT OR DELETE OR UPDATE ON public.stock_lots FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('id');


--
-- Name: stock_movements audit_stock_movements; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_stock_movements AFTER INSERT OR DELETE OR UPDATE ON public.stock_movements FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('id');


--
-- Name: storage_areas audit_storage_areas; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_storage_areas AFTER INSERT OR DELETE OR UPDATE ON public.storage_areas FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('id');


--
-- Name: vendor_contacts audit_vendor_contacts; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_vendor_contacts AFTER INSERT OR DELETE OR UPDATE ON public.vendor_contacts FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('id');


--
-- Name: vendor_ordering_credentials audit_vendor_ordering_credentials; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_vendor_ordering_credentials AFTER INSERT OR DELETE OR UPDATE ON public.vendor_ordering_credentials FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('vendor_id');


--
-- Name: vendors audit_vendors; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_vendors AFTER INSERT OR DELETE OR UPDATE ON public.vendors FOR EACH ROW EXECUTE FUNCTION public.audit_row_change('id');


--
-- Name: count_routines count_routines_assignee; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER count_routines_assignee BEFORE INSERT OR UPDATE OF default_assignee_id ON public.count_routines FOR EACH ROW EXECUTE FUNCTION public.count_routines_assignee_trg();


--
-- Name: count_routines count_routines_touch; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER count_routines_touch BEFORE UPDATE ON public.count_routines FOR EACH ROW EXECUTE FUNCTION public.inventory_touch_updated_at();


--
-- Name: event_types event_types_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER event_types_set_updated_at BEFORE UPDATE ON public.event_types FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: events events_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER events_set_updated_at BEFORE UPDATE ON public.events FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: inventory_categories inventory_categories_rename_products; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER inventory_categories_rename_products AFTER UPDATE OF name ON public.inventory_categories FOR EACH ROW EXECUTE FUNCTION public.inventory_groups_rename_products();


--
-- Name: inventory_categories inventory_categories_touch; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER inventory_categories_touch BEFORE UPDATE ON public.inventory_categories FOR EACH ROW EXECUTE FUNCTION public.inventory_touch_updated_at();


--
-- Name: inventory_counts inventory_counts_touch; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER inventory_counts_touch BEFORE UPDATE ON public.inventory_counts FOR EACH ROW EXECUTE FUNCTION public.inventory_touch_updated_at();


--
-- Name: inventory_subcategories inventory_subcategories_fill_code; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER inventory_subcategories_fill_code BEFORE INSERT ON public.inventory_subcategories FOR EACH ROW EXECUTE FUNCTION public.inventory_subcategories_fill_code();


--
-- Name: inventory_subcategories inventory_subcategories_rename_products; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER inventory_subcategories_rename_products AFTER UPDATE OF name ON public.inventory_subcategories FOR EACH ROW EXECUTE FUNCTION public.inventory_groups_rename_products();


--
-- Name: inventory_subcategories inventory_subcategories_touch; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER inventory_subcategories_touch BEFORE UPDATE ON public.inventory_subcategories FOR EACH ROW EXECUTE FUNCTION public.inventory_touch_updated_at();


--
-- Name: invoices invoice_legacy_po_sync; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER invoice_legacy_po_sync AFTER INSERT OR UPDATE OF purchase_order_id ON public.invoices FOR EACH ROW EXECUTE FUNCTION public._invoice_legacy_po_sync();


--
-- Name: invoice_lines invoice_line_base; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER invoice_line_base BEFORE INSERT OR UPDATE OF unit, quantity, product_id, unit_factor ON public.invoice_lines FOR EACH ROW EXECUTE FUNCTION public._invoice_line_base();


--
-- Name: invoice_lines invoice_line_po_check; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER invoice_line_po_check BEFORE INSERT OR UPDATE OF purchase_order_line_id, invoice_id ON public.invoice_lines FOR EACH ROW EXECUTE FUNCTION public._invoice_line_po_check();


--
-- Name: invoice_purchase_orders invoice_po_link_sync; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER invoice_po_link_sync AFTER INSERT OR DELETE ON public.invoice_purchase_orders FOR EACH ROW EXECUTE FUNCTION public._invoice_po_link_sync();


--
-- Name: item_storage_areas item_storage_areas_touch; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER item_storage_areas_touch BEFORE UPDATE ON public.item_storage_areas FOR EACH ROW EXECUTE FUNCTION public.inventory_touch_updated_at();


--
-- Name: item_units item_units_touch; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER item_units_touch BEFORE UPDATE ON public.item_units FOR EACH ROW EXECUTE FUNCTION public.inventory_touch_updated_at();


--
-- Name: admin_user_roles mirror_admin_user_roles; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER mirror_admin_user_roles AFTER INSERT OR DELETE ON public.admin_user_roles FOR EACH ROW EXECUTE FUNCTION public.mirror_admin_user_role();


--
-- Name: admin_users mirror_admin_users; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER mirror_admin_users AFTER INSERT OR UPDATE ON public.admin_users FOR EACH ROW EXECUTE FUNCTION public.mirror_admin_user_to_person();


--
-- Name: product_locations product_locations_remove_discontinued_from_open_orders; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER product_locations_remove_discontinued_from_open_orders AFTER UPDATE OF status ON public.product_locations FOR EACH ROW EXECUTE FUNCTION public.remove_discontinued_from_open_orders();


--
-- Name: product_locations product_locations_rollup_status; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER product_locations_rollup_status AFTER INSERT OR DELETE OR UPDATE OF status ON public.product_locations FOR EACH ROW EXECUTE FUNCTION public.product_locations_rollup_status();


--
-- Name: product_locations product_locations_sync_target; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER product_locations_sync_target BEFORE UPDATE OF par_level ON public.product_locations FOR EACH ROW EXECUTE FUNCTION public.product_locations_sync_target();


--
-- Name: product_locations product_locations_touch; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER product_locations_touch BEFORE UPDATE ON public.product_locations FOR EACH ROW EXECUTE FUNCTION public.inventory_touch_updated_at();


--
-- Name: products products_push_status_to_locations; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER products_push_status_to_locations AFTER UPDATE OF status ON public.products FOR EACH ROW EXECUTE FUNCTION public.products_push_status_to_locations();


--
-- Name: products products_sync_category; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER products_sync_category BEFORE INSERT OR UPDATE OF subcategory_id, category_id, category ON public.products FOR EACH ROW EXECUTE FUNCTION public.products_sync_category();


--
-- Name: products products_sync_vendor; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER products_sync_vendor BEFORE INSERT OR UPDATE OF vendor_id ON public.products FOR EACH ROW EXECUTE FUNCTION public.products_sync_vendor_name();


--
-- Name: products products_touch; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER products_touch BEFORE UPDATE ON public.products FOR EACH ROW EXECUTE FUNCTION public.inventory_touch_updated_at();


--
-- Name: products products_track_vendor; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER products_track_vendor AFTER INSERT OR UPDATE OF vendor_id ON public.products FOR EACH ROW EXECUTE FUNCTION public.products_track_vendor();


--
-- Name: purchase_order_lines purchase_order_line_order_unit; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER purchase_order_line_order_unit BEFORE INSERT ON public.purchase_order_lines FOR EACH ROW EXECUTE FUNCTION public.purchase_order_line_set_order_unit();


--
-- Name: purchase_order_lines purchase_order_lines_set_vendor; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER purchase_order_lines_set_vendor BEFORE INSERT ON public.purchase_order_lines FOR EACH ROW EXECUTE FUNCTION public.purchase_order_lines_set_vendor();


--
-- Name: purchase_orders purchase_orders_touch; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER purchase_orders_touch BEFORE UPDATE ON public.purchase_orders FOR EACH ROW EXECUTE FUNCTION public.inventory_touch_updated_at();


--
-- Name: routine_runs routine_run_not_skipped; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER routine_run_not_skipped BEFORE UPDATE ON public.routine_runs FOR EACH ROW EXECUTE FUNCTION public._routine_run_not_skipped();


--
-- Name: stock_lots stock_lots_touch; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER stock_lots_touch BEFORE UPDATE ON public.stock_lots FOR EACH ROW EXECUTE FUNCTION public.inventory_touch_updated_at();


--
-- Name: storage_areas storage_areas_touch; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER storage_areas_touch BEFORE UPDATE ON public.storage_areas FOR EACH ROW EXECUTE FUNCTION public.inventory_touch_updated_at();


--
-- Name: vendors vendors_drop_stale_credentials_del; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER vendors_drop_stale_credentials_del BEFORE DELETE ON public.vendors FOR EACH ROW EXECUTE FUNCTION public.vendors_drop_stale_credentials();


--
-- Name: vendors vendors_drop_stale_credentials_upd; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER vendors_drop_stale_credentials_upd AFTER UPDATE OF ordering_method, online_account_type ON public.vendors FOR EACH ROW EXECUTE FUNCTION public.vendors_drop_stale_credentials();


--
-- Name: vendors vendors_propagate_name; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER vendors_propagate_name AFTER UPDATE OF name ON public.vendors FOR EACH ROW WHEN ((old.name IS DISTINCT FROM new.name)) EXECUTE FUNCTION public.vendors_propagate_name();


--
-- Name: vendors vendors_touch; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER vendors_touch BEFORE UPDATE ON public.vendors FOR EACH ROW EXECUTE FUNCTION public.inventory_touch_updated_at();


--
-- Name: admin_user_roles admin_user_roles_role_key_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_user_roles
    ADD CONSTRAINT admin_user_roles_role_key_fkey FOREIGN KEY (role_key) REFERENCES public.staff_roles(key);


--
-- Name: admin_user_roles admin_user_roles_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_user_roles
    ADD CONSTRAINT admin_user_roles_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.admin_users(user_id) ON DELETE CASCADE;


--
-- Name: admin_users admin_users_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_users
    ADD CONSTRAINT admin_users_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: artist_genres artist_genres_artist_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.artist_genres
    ADD CONSTRAINT artist_genres_artist_id_fkey FOREIGN KEY (artist_id) REFERENCES public.artists(id) ON DELETE CASCADE;


--
-- Name: artist_genres artist_genres_genre_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.artist_genres
    ADD CONSTRAINT artist_genres_genre_id_fkey FOREIGN KEY (genre_id) REFERENCES public.genres(id) ON DELETE CASCADE;


--
-- Name: count_routines count_routines_default_assignee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.count_routines
    ADD CONSTRAINT count_routines_default_assignee_id_fkey FOREIGN KEY (default_assignee_id) REFERENCES public.admin_users(user_id) ON DELETE SET NULL;


--
-- Name: count_routines count_routines_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.count_routines
    ADD CONSTRAINT count_routines_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.locations(id);


--
-- Name: event_artists event_artists_artist_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_artists
    ADD CONSTRAINT event_artists_artist_id_fkey FOREIGN KEY (artist_id) REFERENCES public.artists(id) ON DELETE CASCADE;


--
-- Name: event_artists event_artists_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_artists
    ADD CONSTRAINT event_artists_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_occurrence_overrides event_occurrence_overrides_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_occurrence_overrides
    ADD CONSTRAINT event_occurrence_overrides_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: events events_event_type_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.events
    ADD CONSTRAINT events_event_type_id_fkey FOREIGN KEY (event_type_id) REFERENCES public.event_types(id);


--
-- Name: inventory_count_entries inventory_count_entries_area_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_count_entries
    ADD CONSTRAINT inventory_count_entries_area_id_fkey FOREIGN KEY (area_id) REFERENCES public.storage_areas(id) ON DELETE RESTRICT;


--
-- Name: inventory_count_entries inventory_count_entries_count_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_count_entries
    ADD CONSTRAINT inventory_count_entries_count_id_fkey FOREIGN KEY (count_id) REFERENCES public.inventory_counts(id) ON DELETE CASCADE;


--
-- Name: inventory_count_entries inventory_count_entries_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_count_entries
    ADD CONSTRAINT inventory_count_entries_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE RESTRICT;


--
-- Name: inventory_count_lines inventory_count_lines_area_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_count_lines
    ADD CONSTRAINT inventory_count_lines_area_id_fkey FOREIGN KEY (area_id) REFERENCES public.storage_areas(id) ON DELETE SET NULL;


--
-- Name: inventory_count_lines inventory_count_lines_count_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_count_lines
    ADD CONSTRAINT inventory_count_lines_count_id_fkey FOREIGN KEY (count_id) REFERENCES public.inventory_counts(id) ON DELETE CASCADE;


--
-- Name: inventory_count_lines inventory_count_lines_lot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_count_lines
    ADD CONSTRAINT inventory_count_lines_lot_id_fkey FOREIGN KEY (lot_id) REFERENCES public.stock_lots(id) ON DELETE SET NULL;


--
-- Name: inventory_count_lines inventory_count_lines_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_count_lines
    ADD CONSTRAINT inventory_count_lines_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE RESTRICT;


--
-- Name: inventory_counts inventory_counts_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_counts
    ADD CONSTRAINT inventory_counts_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;


--
-- Name: inventory_counts inventory_counts_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_counts
    ADD CONSTRAINT inventory_counts_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.locations(id);


--
-- Name: inventory_counts inventory_counts_submitted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_counts
    ADD CONSTRAINT inventory_counts_submitted_by_fkey FOREIGN KEY (submitted_by) REFERENCES auth.users(id) ON DELETE SET NULL;


--
-- Name: inventory_subcategories inventory_subcategories_category_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_subcategories
    ADD CONSTRAINT inventory_subcategories_category_id_fkey FOREIGN KEY (category_id) REFERENCES public.inventory_categories(id) ON DELETE RESTRICT;


--
-- Name: invoice_files invoice_files_invoice_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_files
    ADD CONSTRAINT invoice_files_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES public.invoices(id) ON DELETE CASCADE;


--
-- Name: invoice_flags invoice_flags_invoice_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_flags
    ADD CONSTRAINT invoice_flags_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES public.invoices(id) ON DELETE CASCADE;


--
-- Name: invoice_flags invoice_flags_invoice_line_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_flags
    ADD CONSTRAINT invoice_flags_invoice_line_id_fkey FOREIGN KEY (invoice_line_id) REFERENCES public.invoice_lines(id) ON DELETE SET NULL;


--
-- Name: invoice_flags invoice_flags_other_invoice_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_flags
    ADD CONSTRAINT invoice_flags_other_invoice_id_fkey FOREIGN KEY (other_invoice_id) REFERENCES public.invoices(id) ON DELETE SET NULL;


--
-- Name: invoice_flags invoice_flags_purchase_order_line_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_flags
    ADD CONSTRAINT invoice_flags_purchase_order_line_id_fkey FOREIGN KEY (purchase_order_line_id) REFERENCES public.purchase_order_lines(id) ON DELETE CASCADE;


--
-- Name: invoice_lines invoice_lines_invoice_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_lines
    ADD CONSTRAINT invoice_lines_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES public.invoices(id) ON DELETE CASCADE;


--
-- Name: invoice_lines invoice_lines_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_lines
    ADD CONSTRAINT invoice_lines_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE SET NULL;


--
-- Name: invoice_lines invoice_lines_purchase_order_line_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_lines
    ADD CONSTRAINT invoice_lines_purchase_order_line_id_fkey FOREIGN KEY (purchase_order_line_id) REFERENCES public.purchase_order_lines(id) ON DELETE SET NULL;


--
-- Name: invoice_payments invoice_payments_invoice_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_payments
    ADD CONSTRAINT invoice_payments_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES public.invoices(id) ON DELETE CASCADE;


--
-- Name: invoice_purchase_orders invoice_purchase_orders_invoice_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_purchase_orders
    ADD CONSTRAINT invoice_purchase_orders_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES public.invoices(id) ON DELETE CASCADE;


--
-- Name: invoice_purchase_orders invoice_purchase_orders_purchase_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoice_purchase_orders
    ADD CONSTRAINT invoice_purchase_orders_purchase_order_id_fkey FOREIGN KEY (purchase_order_id) REFERENCES public.purchase_orders(id) ON DELETE CASCADE;


--
-- Name: invoices invoices_purchase_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT invoices_purchase_order_id_fkey FOREIGN KEY (purchase_order_id) REFERENCES public.purchase_orders(id) ON DELETE SET NULL;


--
-- Name: invoices invoices_vendor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT invoices_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.vendors(id);


--
-- Name: item_storage_areas item_storage_areas_area_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.item_storage_areas
    ADD CONSTRAINT item_storage_areas_area_id_fkey FOREIGN KEY (area_id) REFERENCES public.storage_areas(id) ON DELETE CASCADE;


--
-- Name: item_storage_areas item_storage_areas_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.item_storage_areas
    ADD CONSTRAINT item_storage_areas_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE CASCADE;


--
-- Name: item_units item_units_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.item_units
    ADD CONSTRAINT item_units_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE CASCADE;


--
-- Name: locations locations_organization_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.locations
    ADD CONSTRAINT locations_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);


--
-- Name: order_import_lines order_import_lines_import_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_import_lines
    ADD CONSTRAINT order_import_lines_import_id_fkey FOREIGN KEY (import_id) REFERENCES public.order_imports(id) ON DELETE CASCADE;


--
-- Name: order_import_lines order_import_lines_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_import_lines
    ADD CONSTRAINT order_import_lines_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE SET NULL;


--
-- Name: order_import_lines order_import_lines_unit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_import_lines
    ADD CONSTRAINT order_import_lines_unit_id_fkey FOREIGN KEY (unit_id) REFERENCES public.item_units(id) ON DELETE SET NULL;


--
-- Name: order_imports order_imports_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_imports
    ADD CONSTRAINT order_imports_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.locations(id);


--
-- Name: order_imports order_imports_purchase_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_imports
    ADD CONSTRAINT order_imports_purchase_order_id_fkey FOREIGN KEY (purchase_order_id) REFERENCES public.purchase_orders(id) ON DELETE SET NULL;


--
-- Name: order_imports order_imports_vendor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_imports
    ADD CONSTRAINT order_imports_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.vendors(id);


--
-- Name: people people_organization_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people
    ADD CONSTRAINT people_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);


--
-- Name: people people_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.people
    ADD CONSTRAINT people_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL;


--
-- Name: person_locations person_locations_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.person_locations
    ADD CONSTRAINT person_locations_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.locations(id) ON DELETE CASCADE;


--
-- Name: person_locations person_locations_person_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.person_locations
    ADD CONSTRAINT person_locations_person_id_fkey FOREIGN KEY (person_id) REFERENCES public.people(id) ON DELETE CASCADE;


--
-- Name: person_roles person_roles_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.person_roles
    ADD CONSTRAINT person_roles_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.locations(id) ON DELETE CASCADE;


--
-- Name: person_roles person_roles_person_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.person_roles
    ADD CONSTRAINT person_roles_person_id_fkey FOREIGN KEY (person_id) REFERENCES public.people(id) ON DELETE CASCADE;


--
-- Name: person_roles person_roles_role_key_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.person_roles
    ADD CONSTRAINT person_roles_role_key_fkey FOREIGN KEY (role_key) REFERENCES public.staff_roles(key) ON UPDATE CASCADE;


--
-- Name: po_receipt_lines po_receipt_lines_area_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.po_receipt_lines
    ADD CONSTRAINT po_receipt_lines_area_id_fkey FOREIGN KEY (area_id) REFERENCES public.storage_areas(id) ON DELETE SET NULL;


--
-- Name: po_receipt_lines po_receipt_lines_lot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.po_receipt_lines
    ADD CONSTRAINT po_receipt_lines_lot_id_fkey FOREIGN KEY (lot_id) REFERENCES public.stock_lots(id) ON DELETE SET NULL;


--
-- Name: po_receipt_lines po_receipt_lines_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.po_receipt_lines
    ADD CONSTRAINT po_receipt_lines_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE RESTRICT;


--
-- Name: po_receipt_lines po_receipt_lines_purchase_order_line_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.po_receipt_lines
    ADD CONSTRAINT po_receipt_lines_purchase_order_line_id_fkey FOREIGN KEY (purchase_order_line_id) REFERENCES public.purchase_order_lines(id) ON DELETE RESTRICT;


--
-- Name: po_receipt_lines po_receipt_lines_receipt_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.po_receipt_lines
    ADD CONSTRAINT po_receipt_lines_receipt_id_fkey FOREIGN KEY (receipt_id) REFERENCES public.po_receipts(id) ON DELETE CASCADE;


--
-- Name: po_receipts po_receipts_purchase_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.po_receipts
    ADD CONSTRAINT po_receipts_purchase_order_id_fkey FOREIGN KEY (purchase_order_id) REFERENCES public.purchase_orders(id) ON DELETE RESTRICT;


--
-- Name: product_locations product_locations_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_locations
    ADD CONSTRAINT product_locations_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.locations(id) ON DELETE CASCADE;


--
-- Name: product_locations product_locations_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_locations
    ADD CONSTRAINT product_locations_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE CASCADE;


--
-- Name: product_price_history product_price_history_invoice_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_price_history
    ADD CONSTRAINT product_price_history_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES public.invoices(id) ON DELETE RESTRICT;


--
-- Name: product_price_history product_price_history_invoice_line_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_price_history
    ADD CONSTRAINT product_price_history_invoice_line_id_fkey FOREIGN KEY (invoice_line_id) REFERENCES public.invoice_lines(id) ON DELETE RESTRICT;


--
-- Name: product_price_history product_price_history_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_price_history
    ADD CONSTRAINT product_price_history_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE CASCADE;


--
-- Name: product_price_history product_price_history_vendor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_price_history
    ADD CONSTRAINT product_price_history_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.vendors(id);


--
-- Name: product_vendor_history product_vendor_history_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_vendor_history
    ADD CONSTRAINT product_vendor_history_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE CASCADE;


--
-- Name: product_vendor_history product_vendor_history_vendor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_vendor_history
    ADD CONSTRAINT product_vendor_history_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.vendors(id) ON DELETE RESTRICT;


--
-- Name: products products_category_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_category_id_fkey FOREIGN KEY (category_id) REFERENCES public.inventory_categories(id);


--
-- Name: products products_count_unit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_count_unit_id_fkey FOREIGN KEY (count_unit_id) REFERENCES public.item_units(id) ON DELETE SET NULL;


--
-- Name: products products_subcategory_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_subcategory_id_fkey FOREIGN KEY (subcategory_id) REFERENCES public.inventory_subcategories(id);


--
-- Name: products products_vendor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.vendors(id) ON DELETE RESTRICT;


--
-- Name: purchase_order_lines purchase_order_lines_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_order_lines
    ADD CONSTRAINT purchase_order_lines_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE RESTRICT;


--
-- Name: purchase_order_lines purchase_order_lines_purchase_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_order_lines
    ADD CONSTRAINT purchase_order_lines_purchase_order_id_fkey FOREIGN KEY (purchase_order_id) REFERENCES public.purchase_orders(id) ON DELETE CASCADE;


--
-- Name: purchase_order_lines purchase_order_lines_vendor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_order_lines
    ADD CONSTRAINT purchase_order_lines_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.vendors(id) ON DELETE RESTRICT;


--
-- Name: purchase_orders purchase_orders_inventory_count_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_orders
    ADD CONSTRAINT purchase_orders_inventory_count_id_fkey FOREIGN KEY (inventory_count_id) REFERENCES public.inventory_counts(id) ON DELETE RESTRICT;


--
-- Name: purchase_orders purchase_orders_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_orders
    ADD CONSTRAINT purchase_orders_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.locations(id);


--
-- Name: purchase_orders purchase_orders_vendor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_orders
    ADD CONSTRAINT purchase_orders_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.vendors(id);


--
-- Name: routine_assignments routine_assignments_routine_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.routine_assignments
    ADD CONSTRAINT routine_assignments_routine_id_fkey FOREIGN KEY (routine_id) REFERENCES public.count_routines(id) ON DELETE CASCADE;


--
-- Name: routine_assignments routine_assignments_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.routine_assignments
    ADD CONSTRAINT routine_assignments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.admin_users(user_id) ON DELETE CASCADE;


--
-- Name: routine_check_items routine_check_items_area_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.routine_check_items
    ADD CONSTRAINT routine_check_items_area_id_fkey FOREIGN KEY (area_id) REFERENCES public.storage_areas(id) ON DELETE CASCADE;


--
-- Name: routine_check_items routine_check_items_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.routine_check_items
    ADD CONSTRAINT routine_check_items_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE CASCADE;


--
-- Name: routine_check_items routine_check_items_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.routine_check_items
    ADD CONSTRAINT routine_check_items_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.routine_runs(id) ON DELETE CASCADE;


--
-- Name: routine_runs routine_runs_assignee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.routine_runs
    ADD CONSTRAINT routine_runs_assignee_id_fkey FOREIGN KEY (assignee_id) REFERENCES public.admin_users(user_id) ON DELETE SET NULL;


--
-- Name: routine_runs routine_runs_count_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.routine_runs
    ADD CONSTRAINT routine_runs_count_id_fkey FOREIGN KEY (count_id) REFERENCES public.inventory_counts(id) ON DELETE SET NULL;


--
-- Name: routine_runs routine_runs_routine_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.routine_runs
    ADD CONSTRAINT routine_runs_routine_id_fkey FOREIGN KEY (routine_id) REFERENCES public.count_routines(id) ON DELETE CASCADE;


--
-- Name: staff_role_permissions staff_role_permissions_permission_key_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_role_permissions
    ADD CONSTRAINT staff_role_permissions_permission_key_fkey FOREIGN KEY (permission_key) REFERENCES public.staff_permissions(key) ON DELETE CASCADE;


--
-- Name: staff_role_permissions staff_role_permissions_role_key_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_role_permissions
    ADD CONSTRAINT staff_role_permissions_role_key_fkey FOREIGN KEY (role_key) REFERENCES public.staff_roles(key) ON DELETE CASCADE;


--
-- Name: staff_roles staff_roles_organization_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_roles
    ADD CONSTRAINT staff_roles_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id);


--
-- Name: stock_lots stock_lots_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_lots
    ADD CONSTRAINT stock_lots_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.locations(id);


--
-- Name: stock_lots stock_lots_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_lots
    ADD CONSTRAINT stock_lots_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE CASCADE;


--
-- Name: stock_movements stock_movements_area_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_movements
    ADD CONSTRAINT stock_movements_area_id_fkey FOREIGN KEY (area_id) REFERENCES public.storage_areas(id) ON DELETE SET NULL;


--
-- Name: stock_movements stock_movements_count_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_movements
    ADD CONSTRAINT stock_movements_count_id_fkey FOREIGN KEY (count_id) REFERENCES public.inventory_counts(id) ON DELETE SET NULL;


--
-- Name: stock_movements stock_movements_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_movements
    ADD CONSTRAINT stock_movements_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.locations(id);


--
-- Name: stock_movements stock_movements_lot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_movements
    ADD CONSTRAINT stock_movements_lot_id_fkey FOREIGN KEY (lot_id) REFERENCES public.stock_lots(id) ON DELETE SET NULL;


--
-- Name: stock_movements stock_movements_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_movements
    ADD CONSTRAINT stock_movements_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE RESTRICT;


--
-- Name: stock_movements stock_movements_purchase_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_movements
    ADD CONSTRAINT stock_movements_purchase_order_id_fkey FOREIGN KEY (purchase_order_id) REFERENCES public.purchase_orders(id) ON DELETE SET NULL;


--
-- Name: stock_movements stock_movements_purchase_order_line_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_movements
    ADD CONSTRAINT stock_movements_purchase_order_line_id_fkey FOREIGN KEY (purchase_order_line_id) REFERENCES public.purchase_order_lines(id) ON DELETE SET NULL;


--
-- Name: stock_movements stock_movements_receipt_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_movements
    ADD CONSTRAINT stock_movements_receipt_fk FOREIGN KEY (receipt_id) REFERENCES public.po_receipts(id) ON DELETE SET NULL;


--
-- Name: storage_areas storage_areas_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.storage_areas
    ADD CONSTRAINT storage_areas_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.locations(id);


--
-- Name: vendor_contacts vendor_contacts_vendor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vendor_contacts
    ADD CONSTRAINT vendor_contacts_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.vendors(id) ON DELETE CASCADE;


--
-- Name: vendor_credential_events vendor_credential_events_vendor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vendor_credential_events
    ADD CONSTRAINT vendor_credential_events_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.vendors(id) ON DELETE CASCADE;


--
-- Name: vendor_ordering_credentials vendor_ordering_credentials_vendor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vendor_ordering_credentials
    ADD CONSTRAINT vendor_ordering_credentials_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.vendors(id) ON DELETE CASCADE;


--
-- Name: vendor_products vendor_products_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vendor_products
    ADD CONSTRAINT vendor_products_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE CASCADE;


--
-- Name: vendor_products vendor_products_purchase_unit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vendor_products
    ADD CONSTRAINT vendor_products_purchase_unit_id_fkey FOREIGN KEY (purchase_unit_id) REFERENCES public.item_units(id) ON DELETE SET NULL;


--
-- Name: vendor_products vendor_products_vendor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vendor_products
    ADD CONSTRAINT vendor_products_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.vendors(id) ON DELETE CASCADE;


--
-- Name: admin_user_roles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.admin_user_roles ENABLE ROW LEVEL SECURITY;

--
-- Name: admin_user_roles admin_user_roles_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY admin_user_roles_select ON public.admin_user_roles FOR SELECT TO authenticated USING (((user_id = auth.uid()) OR public.has_permission('users.manage'::text)));


--
-- Name: admin_users; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.admin_users ENABLE ROW LEVEL SECURITY;

--
-- Name: admin_users admin_users_select_manager; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY admin_users_select_manager ON public.admin_users FOR SELECT TO authenticated USING (public.has_permission('users.manage'::text));


--
-- Name: admin_users admin_users_select_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY admin_users_select_own ON public.admin_users FOR SELECT USING ((auth.uid() = user_id));


--
-- Name: artist_genres; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.artist_genres ENABLE ROW LEVEL SECURITY;

--
-- Name: artist_genres artist_genres_public_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY artist_genres_public_read ON public.artist_genres FOR SELECT USING (true);


--
-- Name: artists; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.artists ENABLE ROW LEVEL SECURITY;

--
-- Name: artists artists_admin_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY artists_admin_delete ON public.artists FOR DELETE TO authenticated USING (public.has_permission('events.manage'::text));


--
-- Name: artists artists_admin_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY artists_admin_insert ON public.artists FOR INSERT TO authenticated WITH CHECK (public.has_permission('events.manage'::text));


--
-- Name: artists artists_admin_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY artists_admin_select ON public.artists FOR SELECT TO authenticated USING (public.has_permission('events.manage'::text));


--
-- Name: artists artists_admin_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY artists_admin_update ON public.artists FOR UPDATE TO authenticated USING (public.has_permission('events.manage'::text)) WITH CHECK (public.has_permission('events.manage'::text));


--
-- Name: artists artists_public_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY artists_public_read ON public.artists FOR SELECT USING (is_active);


--
-- Name: audit_log; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;

--
-- Name: audit_log audit_log_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY audit_log_select ON public.audit_log FOR SELECT TO authenticated USING (public.has_permission('audit.view'::text));


--
-- Name: count_routines; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.count_routines ENABLE ROW LEVEL SECURITY;

--
-- Name: count_routines count_routines_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY count_routines_delete ON public.count_routines FOR DELETE TO authenticated USING (public.has_permission('inventory.manage'::text));


--
-- Name: count_routines count_routines_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY count_routines_insert ON public.count_routines FOR INSERT TO authenticated WITH CHECK (public.has_permission('inventory.manage'::text));


--
-- Name: count_routines count_routines_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY count_routines_select ON public.count_routines FOR SELECT TO authenticated USING (public.can_view_inventory());


--
-- Name: count_routines count_routines_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY count_routines_update ON public.count_routines FOR UPDATE TO authenticated USING (public.has_permission('inventory.manage'::text)) WITH CHECK (public.has_permission('inventory.manage'::text));


--
-- Name: event_artists; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_artists ENABLE ROW LEVEL SECURITY;

--
-- Name: event_artists event_artists_admin_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY event_artists_admin_delete ON public.event_artists FOR DELETE TO authenticated USING (public.has_permission('events.manage'::text));


--
-- Name: event_artists event_artists_admin_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY event_artists_admin_insert ON public.event_artists FOR INSERT TO authenticated WITH CHECK (public.has_permission('events.manage'::text));


--
-- Name: event_artists event_artists_admin_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY event_artists_admin_select ON public.event_artists FOR SELECT TO authenticated USING (public.has_permission('events.manage'::text));


--
-- Name: event_artists event_artists_admin_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY event_artists_admin_update ON public.event_artists FOR UPDATE TO authenticated USING (public.has_permission('events.manage'::text)) WITH CHECK (public.has_permission('events.manage'::text));


--
-- Name: event_artists event_artists_public_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY event_artists_public_read ON public.event_artists FOR SELECT USING (true);


--
-- Name: event_occurrence_overrides; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_occurrence_overrides ENABLE ROW LEVEL SECURITY;

--
-- Name: event_occurrence_overrides event_occurrence_overrides_admin_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY event_occurrence_overrides_admin_delete ON public.event_occurrence_overrides FOR DELETE TO authenticated USING (public.has_permission('events.manage'::text));


--
-- Name: event_occurrence_overrides event_occurrence_overrides_admin_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY event_occurrence_overrides_admin_insert ON public.event_occurrence_overrides FOR INSERT TO authenticated WITH CHECK (public.has_permission('events.manage'::text));


--
-- Name: event_occurrence_overrides event_occurrence_overrides_admin_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY event_occurrence_overrides_admin_select ON public.event_occurrence_overrides FOR SELECT TO authenticated USING (public.has_permission('events.manage'::text));


--
-- Name: event_occurrence_overrides event_occurrence_overrides_admin_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY event_occurrence_overrides_admin_update ON public.event_occurrence_overrides FOR UPDATE TO authenticated USING (public.has_permission('events.manage'::text)) WITH CHECK (public.has_permission('events.manage'::text));


--
-- Name: event_occurrence_overrides event_overrides_public_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY event_overrides_public_read ON public.event_occurrence_overrides FOR SELECT USING (true);


--
-- Name: event_types; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_types ENABLE ROW LEVEL SECURITY;

--
-- Name: event_types event_types_admin_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY event_types_admin_delete ON public.event_types FOR DELETE TO authenticated USING (public.has_permission('events.manage'::text));


--
-- Name: event_types event_types_admin_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY event_types_admin_insert ON public.event_types FOR INSERT TO authenticated WITH CHECK (public.has_permission('events.manage'::text));


--
-- Name: event_types event_types_admin_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY event_types_admin_select ON public.event_types FOR SELECT TO authenticated USING (public.has_permission('events.manage'::text));


--
-- Name: event_types event_types_admin_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY event_types_admin_update ON public.event_types FOR UPDATE TO authenticated USING (public.has_permission('events.manage'::text)) WITH CHECK (public.has_permission('events.manage'::text));


--
-- Name: event_types event_types_public_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY event_types_public_read ON public.event_types FOR SELECT USING (is_active);


--
-- Name: events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;

--
-- Name: events events_admin_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY events_admin_delete ON public.events FOR DELETE TO authenticated USING (public.has_permission('events.manage'::text));


--
-- Name: events events_admin_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY events_admin_insert ON public.events FOR INSERT TO authenticated WITH CHECK (public.has_permission('events.manage'::text));


--
-- Name: events events_admin_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY events_admin_select ON public.events FOR SELECT TO authenticated USING (public.has_permission('events.manage'::text));


--
-- Name: events events_admin_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY events_admin_update ON public.events FOR UPDATE TO authenticated USING (public.has_permission('events.manage'::text)) WITH CHECK (public.has_permission('events.manage'::text));


--
-- Name: events events_public_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY events_public_read ON public.events FOR SELECT USING (is_published);


--
-- Name: genres; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.genres ENABLE ROW LEVEL SECURITY;

--
-- Name: genres genres_public_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY genres_public_read ON public.genres FOR SELECT USING (true);


--
-- Name: inventory_categories; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.inventory_categories ENABLE ROW LEVEL SECURITY;

--
-- Name: inventory_categories inventory_categories_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY inventory_categories_delete ON public.inventory_categories FOR DELETE TO authenticated USING (public.has_permission('inventory.manage'::text));


--
-- Name: inventory_categories inventory_categories_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY inventory_categories_insert ON public.inventory_categories FOR INSERT TO authenticated WITH CHECK (public.has_permission('inventory.manage'::text));


--
-- Name: inventory_categories inventory_categories_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY inventory_categories_select ON public.inventory_categories FOR SELECT TO authenticated USING (public.can_view_inventory());


--
-- Name: inventory_categories inventory_categories_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY inventory_categories_update ON public.inventory_categories FOR UPDATE TO authenticated USING (public.has_permission('inventory.manage'::text)) WITH CHECK (public.has_permission('inventory.manage'::text));


--
-- Name: inventory_count_entries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.inventory_count_entries ENABLE ROW LEVEL SECURITY;

--
-- Name: inventory_count_entries inventory_count_entries_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY inventory_count_entries_select ON public.inventory_count_entries FOR SELECT TO authenticated USING (public.can_view_inventory());


--
-- Name: inventory_count_lines; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.inventory_count_lines ENABLE ROW LEVEL SECURITY;

--
-- Name: inventory_count_lines inventory_count_lines_admin_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY inventory_count_lines_admin_select ON public.inventory_count_lines FOR SELECT TO authenticated USING (public.can_view_inventory());


--
-- Name: inventory_counts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.inventory_counts ENABLE ROW LEVEL SECURITY;

--
-- Name: inventory_counts inventory_counts_admin_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY inventory_counts_admin_select ON public.inventory_counts FOR SELECT TO authenticated USING (public.can_view_inventory());


--
-- Name: inventory_settings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.inventory_settings ENABLE ROW LEVEL SECURITY;

--
-- Name: inventory_settings inventory_settings_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY inventory_settings_select ON public.inventory_settings FOR SELECT TO authenticated USING (public.can_view_inventory());


--
-- Name: inventory_subcategories; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.inventory_subcategories ENABLE ROW LEVEL SECURITY;

--
-- Name: inventory_subcategories inventory_subcategories_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY inventory_subcategories_delete ON public.inventory_subcategories FOR DELETE TO authenticated USING (public.has_permission('inventory.manage'::text));


--
-- Name: inventory_subcategories inventory_subcategories_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY inventory_subcategories_insert ON public.inventory_subcategories FOR INSERT TO authenticated WITH CHECK (public.has_permission('inventory.manage'::text));


--
-- Name: inventory_subcategories inventory_subcategories_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY inventory_subcategories_select ON public.inventory_subcategories FOR SELECT TO authenticated USING (public.can_view_inventory());


--
-- Name: inventory_subcategories inventory_subcategories_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY inventory_subcategories_update ON public.inventory_subcategories FOR UPDATE TO authenticated USING (public.has_permission('inventory.manage'::text)) WITH CHECK (public.has_permission('inventory.manage'::text));


--
-- Name: invoice_files; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.invoice_files ENABLE ROW LEVEL SECURITY;

--
-- Name: invoice_files invoice_files_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY invoice_files_select ON public.invoice_files FOR SELECT TO authenticated USING ((public.has_permission('orders.manage'::text) OR public.has_permission('inventory.manage'::text) OR public.has_permission('invoices.pay'::text)));


--
-- Name: invoice_flags; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.invoice_flags ENABLE ROW LEVEL SECURITY;

--
-- Name: invoice_flags invoice_flags_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY invoice_flags_select ON public.invoice_flags FOR SELECT TO authenticated USING ((public.has_permission('orders.manage'::text) OR public.has_permission('inventory.manage'::text) OR public.has_permission('invoices.pay'::text)));


--
-- Name: invoice_lines; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.invoice_lines ENABLE ROW LEVEL SECURITY;

--
-- Name: invoice_lines invoice_lines_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY invoice_lines_select ON public.invoice_lines FOR SELECT TO authenticated USING ((public.has_permission('orders.manage'::text) OR public.has_permission('inventory.manage'::text)));


--
-- Name: invoice_lines invoice_lines_write; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY invoice_lines_write ON public.invoice_lines TO authenticated USING ((public.has_permission('orders.manage'::text) AND (EXISTS ( SELECT 1
   FROM public.invoices i
  WHERE ((i.id = invoice_lines.invoice_id) AND (i.status <> 'approved'::text)))))) WITH CHECK ((public.has_permission('orders.manage'::text) AND (EXISTS ( SELECT 1
   FROM public.invoices i
  WHERE ((i.id = invoice_lines.invoice_id) AND (i.status <> 'approved'::text))))));


--
-- Name: invoice_payments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.invoice_payments ENABLE ROW LEVEL SECURITY;

--
-- Name: invoice_payments invoice_payments_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY invoice_payments_select ON public.invoice_payments FOR SELECT TO authenticated USING ((public.has_permission('orders.manage'::text) OR public.has_permission('inventory.manage'::text) OR public.has_permission('invoices.pay'::text)));


--
-- Name: invoice_purchase_orders; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.invoice_purchase_orders ENABLE ROW LEVEL SECURITY;

--
-- Name: invoice_purchase_orders invoice_purchase_orders_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY invoice_purchase_orders_select ON public.invoice_purchase_orders FOR SELECT TO authenticated USING ((public.has_permission('orders.manage'::text) OR public.has_permission('inventory.manage'::text) OR public.has_permission('invoices.pay'::text)));


--
-- Name: invoices; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;

--
-- Name: invoices invoices_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY invoices_delete ON public.invoices FOR DELETE TO authenticated USING ((public.has_permission('orders.manage'::text) AND (status <> 'approved'::text)));


--
-- Name: invoices invoices_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY invoices_insert ON public.invoices FOR INSERT TO authenticated WITH CHECK ((public.has_permission('orders.manage'::text) AND (status = 'uploading'::text) AND (approved_at IS NULL)));


--
-- Name: invoices invoices_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY invoices_select ON public.invoices FOR SELECT TO authenticated USING ((public.has_permission('orders.manage'::text) OR public.has_permission('inventory.manage'::text)));


--
-- Name: invoices invoices_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY invoices_update ON public.invoices FOR UPDATE TO authenticated USING ((public.has_permission('orders.manage'::text) AND (status <> 'approved'::text))) WITH CHECK ((public.has_permission('orders.manage'::text) AND (status <> 'approved'::text) AND (approved_at IS NULL)));


--
-- Name: item_storage_areas; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.item_storage_areas ENABLE ROW LEVEL SECURITY;

--
-- Name: item_storage_areas item_storage_areas_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY item_storage_areas_delete ON public.item_storage_areas FOR DELETE TO authenticated USING (public.has_permission('inventory.manage'::text));


--
-- Name: item_storage_areas item_storage_areas_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY item_storage_areas_insert ON public.item_storage_areas FOR INSERT TO authenticated WITH CHECK (public.has_permission('inventory.manage'::text));


--
-- Name: item_storage_areas item_storage_areas_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY item_storage_areas_select ON public.item_storage_areas FOR SELECT TO authenticated USING (public.can_view_inventory());


--
-- Name: item_storage_areas item_storage_areas_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY item_storage_areas_update ON public.item_storage_areas FOR UPDATE TO authenticated USING (public.has_permission('inventory.manage'::text)) WITH CHECK (public.has_permission('inventory.manage'::text));


--
-- Name: item_units; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.item_units ENABLE ROW LEVEL SECURITY;

--
-- Name: item_units item_units_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY item_units_delete ON public.item_units FOR DELETE TO authenticated USING (public.has_permission('inventory.manage'::text));


--
-- Name: item_units item_units_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY item_units_insert ON public.item_units FOR INSERT TO authenticated WITH CHECK (public.has_permission('inventory.manage'::text));


--
-- Name: item_units item_units_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY item_units_select ON public.item_units FOR SELECT TO authenticated USING (public.can_view_inventory());


--
-- Name: item_units item_units_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY item_units_update ON public.item_units FOR UPDATE TO authenticated USING (public.has_permission('inventory.manage'::text)) WITH CHECK (public.has_permission('inventory.manage'::text));


--
-- Name: locations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.locations ENABLE ROW LEVEL SECURITY;

--
-- Name: locations locations_admin_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY locations_admin_select ON public.locations FOR SELECT TO authenticated USING (public.is_admin());


--
-- Name: order_import_lines; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.order_import_lines ENABLE ROW LEVEL SECURITY;

--
-- Name: order_import_lines order_import_lines_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY order_import_lines_select ON public.order_import_lines FOR SELECT TO authenticated USING (public.has_permission('orders.manage'::text));


--
-- Name: order_import_lines order_import_lines_write; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY order_import_lines_write ON public.order_import_lines TO authenticated USING ((public.has_permission('orders.manage'::text) AND (EXISTS ( SELECT 1
   FROM public.order_imports i
  WHERE ((i.id = order_import_lines.import_id) AND (i.status <> 'imported'::text)))))) WITH CHECK ((public.has_permission('orders.manage'::text) AND (EXISTS ( SELECT 1
   FROM public.order_imports i
  WHERE ((i.id = order_import_lines.import_id) AND (i.status <> 'imported'::text))))));


--
-- Name: order_imports; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.order_imports ENABLE ROW LEVEL SECURITY;

--
-- Name: order_imports order_imports_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY order_imports_delete ON public.order_imports FOR DELETE TO authenticated USING ((public.has_permission('orders.manage'::text) AND (status <> 'imported'::text)));


--
-- Name: order_imports order_imports_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY order_imports_insert ON public.order_imports FOR INSERT TO authenticated WITH CHECK ((public.has_permission('orders.manage'::text) AND (status = ANY (ARRAY['uploading'::text, 'extracting'::text]))));


--
-- Name: order_imports order_imports_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY order_imports_select ON public.order_imports FOR SELECT TO authenticated USING (public.has_permission('orders.manage'::text));


--
-- Name: order_imports order_imports_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY order_imports_update ON public.order_imports FOR UPDATE TO authenticated USING ((public.has_permission('orders.manage'::text) AND (status <> 'imported'::text))) WITH CHECK ((public.has_permission('orders.manage'::text) AND (status <> 'imported'::text)));


--
-- Name: organizations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;

--
-- Name: organizations organizations_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY organizations_select ON public.organizations FOR SELECT TO authenticated USING (public.is_admin());


--
-- Name: people; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.people ENABLE ROW LEVEL SECURITY;

--
-- Name: people people_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY people_select ON public.people FOR SELECT TO authenticated USING (((user_id = auth.uid()) OR public.has_permission('users.manage'::text)));


--
-- Name: person_locations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.person_locations ENABLE ROW LEVEL SECURITY;

--
-- Name: person_locations person_locations_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY person_locations_select ON public.person_locations FOR SELECT TO authenticated USING ((public.has_permission('users.manage'::text) OR (EXISTS ( SELECT 1
   FROM public.people p
  WHERE ((p.id = person_locations.person_id) AND (p.user_id = auth.uid()))))));


--
-- Name: person_roles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.person_roles ENABLE ROW LEVEL SECURITY;

--
-- Name: person_roles person_roles_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY person_roles_select ON public.person_roles FOR SELECT TO authenticated USING ((public.has_permission('users.manage'::text) OR (EXISTS ( SELECT 1
   FROM public.people p
  WHERE ((p.id = person_roles.person_id) AND (p.user_id = auth.uid()))))));


--
-- Name: po_receipt_lines; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.po_receipt_lines ENABLE ROW LEVEL SECURITY;

--
-- Name: po_receipt_lines po_receipt_lines_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY po_receipt_lines_select ON public.po_receipt_lines FOR SELECT TO authenticated USING (public.can_view_inventory());


--
-- Name: po_receipts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.po_receipts ENABLE ROW LEVEL SECURITY;

--
-- Name: po_receipts po_receipts_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY po_receipts_select ON public.po_receipts FOR SELECT TO authenticated USING (public.can_view_inventory());


--
-- Name: product_locations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.product_locations ENABLE ROW LEVEL SECURITY;

--
-- Name: product_locations product_locations_admin_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY product_locations_admin_delete ON public.product_locations FOR DELETE TO authenticated USING (public.has_permission('inventory.manage'::text));


--
-- Name: product_locations product_locations_admin_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY product_locations_admin_insert ON public.product_locations FOR INSERT TO authenticated WITH CHECK (public.has_permission('inventory.manage'::text));


--
-- Name: product_locations product_locations_admin_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY product_locations_admin_select ON public.product_locations FOR SELECT TO authenticated USING (public.can_view_inventory());


--
-- Name: product_locations product_locations_admin_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY product_locations_admin_update ON public.product_locations FOR UPDATE TO authenticated USING (public.has_permission('inventory.manage'::text)) WITH CHECK (public.has_permission('inventory.manage'::text));


--
-- Name: product_price_history; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.product_price_history ENABLE ROW LEVEL SECURITY;

--
-- Name: product_price_history product_price_history_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY product_price_history_select ON public.product_price_history FOR SELECT TO authenticated USING (public.can_view_inventory());


--
-- Name: product_vendor_history; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.product_vendor_history ENABLE ROW LEVEL SECURITY;

--
-- Name: product_vendor_history product_vendor_history_admin_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY product_vendor_history_admin_select ON public.product_vendor_history FOR SELECT TO authenticated USING (public.can_view_inventory());


--
-- Name: products; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;

--
-- Name: products products_admin_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY products_admin_delete ON public.products FOR DELETE TO authenticated USING (public.has_permission('inventory.manage'::text));


--
-- Name: products products_admin_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY products_admin_insert ON public.products FOR INSERT TO authenticated WITH CHECK (public.has_permission('inventory.manage'::text));


--
-- Name: products products_admin_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY products_admin_select ON public.products FOR SELECT TO authenticated USING (public.can_view_inventory());


--
-- Name: products products_admin_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY products_admin_update ON public.products FOR UPDATE TO authenticated USING (public.has_permission('inventory.manage'::text)) WITH CHECK (public.has_permission('inventory.manage'::text));


--
-- Name: purchase_order_lines; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.purchase_order_lines ENABLE ROW LEVEL SECURITY;

--
-- Name: purchase_order_lines purchase_order_lines_admin_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY purchase_order_lines_admin_select ON public.purchase_order_lines FOR SELECT TO authenticated USING (public.has_permission('orders.manage'::text));


--
-- Name: purchase_orders; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.purchase_orders ENABLE ROW LEVEL SECURITY;

--
-- Name: purchase_orders purchase_orders_admin_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY purchase_orders_admin_select ON public.purchase_orders FOR SELECT TO authenticated USING (public.has_permission('orders.manage'::text));


--
-- Name: routine_assignments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.routine_assignments ENABLE ROW LEVEL SECURITY;

--
-- Name: routine_assignments routine_assignments_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY routine_assignments_select ON public.routine_assignments FOR SELECT USING (public.can_view_inventory());


--
-- Name: routine_check_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.routine_check_items ENABLE ROW LEVEL SECURITY;

--
-- Name: routine_check_items routine_check_items_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY routine_check_items_select ON public.routine_check_items FOR SELECT TO authenticated USING (public.can_view_inventory());


--
-- Name: routine_runs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.routine_runs ENABLE ROW LEVEL SECURITY;

--
-- Name: routine_runs routine_runs_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY routine_runs_select ON public.routine_runs FOR SELECT TO authenticated USING (public.can_view_inventory());


--
-- Name: staff_permissions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_permissions ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_permissions staff_permissions_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY staff_permissions_select ON public.staff_permissions FOR SELECT TO authenticated USING (public.is_admin());


--
-- Name: staff_role_permissions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_role_permissions ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_role_permissions staff_role_permissions_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY staff_role_permissions_select ON public.staff_role_permissions FOR SELECT TO authenticated USING (public.is_admin());


--
-- Name: staff_roles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_roles ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_roles staff_roles_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY staff_roles_select ON public.staff_roles FOR SELECT TO authenticated USING (public.is_admin());


--
-- Name: stock_lots; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.stock_lots ENABLE ROW LEVEL SECURITY;

--
-- Name: stock_lots stock_lots_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY stock_lots_select ON public.stock_lots FOR SELECT TO authenticated USING (public.can_view_inventory());


--
-- Name: stock_movements; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.stock_movements ENABLE ROW LEVEL SECURITY;

--
-- Name: stock_movements stock_movements_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY stock_movements_select ON public.stock_movements FOR SELECT TO authenticated USING (public.can_view_inventory());


--
-- Name: storage_areas; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.storage_areas ENABLE ROW LEVEL SECURITY;

--
-- Name: storage_areas storage_areas_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY storage_areas_delete ON public.storage_areas FOR DELETE TO authenticated USING (public.has_permission('inventory.manage'::text));


--
-- Name: storage_areas storage_areas_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY storage_areas_insert ON public.storage_areas FOR INSERT TO authenticated WITH CHECK (public.has_permission('inventory.manage'::text));


--
-- Name: storage_areas storage_areas_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY storage_areas_select ON public.storage_areas FOR SELECT TO authenticated USING (public.can_view_inventory());


--
-- Name: storage_areas storage_areas_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY storage_areas_update ON public.storage_areas FOR UPDATE TO authenticated USING (public.has_permission('inventory.manage'::text)) WITH CHECK (public.has_permission('inventory.manage'::text));


--
-- Name: vendor_contacts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.vendor_contacts ENABLE ROW LEVEL SECURITY;

--
-- Name: vendor_contacts vendor_contacts_admin_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY vendor_contacts_admin_delete ON public.vendor_contacts FOR DELETE TO authenticated USING (public.has_permission('inventory.manage'::text));


--
-- Name: vendor_contacts vendor_contacts_admin_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY vendor_contacts_admin_insert ON public.vendor_contacts FOR INSERT TO authenticated WITH CHECK (public.has_permission('inventory.manage'::text));


--
-- Name: vendor_contacts vendor_contacts_admin_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY vendor_contacts_admin_select ON public.vendor_contacts FOR SELECT TO authenticated USING (public.can_view_inventory());


--
-- Name: vendor_contacts vendor_contacts_admin_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY vendor_contacts_admin_update ON public.vendor_contacts FOR UPDATE TO authenticated USING (public.has_permission('inventory.manage'::text)) WITH CHECK (public.has_permission('inventory.manage'::text));


--
-- Name: vendor_credential_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.vendor_credential_events ENABLE ROW LEVEL SECURITY;

--
-- Name: vendor_credential_events vendor_credential_events_admin_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY vendor_credential_events_admin_select ON public.vendor_credential_events FOR SELECT TO authenticated USING ((public.has_permission('inventory.manage'::text) OR public.has_permission('orders.manage'::text)));


--
-- Name: vendor_ordering_credentials; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.vendor_ordering_credentials ENABLE ROW LEVEL SECURITY;

--
-- Name: vendor_ordering_credentials vendor_ordering_credentials_admin_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY vendor_ordering_credentials_admin_select ON public.vendor_ordering_credentials FOR SELECT TO authenticated USING ((public.has_permission('inventory.manage'::text) OR public.has_permission('orders.manage'::text)));


--
-- Name: vendor_products; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.vendor_products ENABLE ROW LEVEL SECURITY;

--
-- Name: vendor_products vendor_products_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY vendor_products_delete ON public.vendor_products FOR DELETE TO authenticated USING (public.has_permission('inventory.manage'::text));


--
-- Name: vendor_products vendor_products_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY vendor_products_insert ON public.vendor_products FOR INSERT TO authenticated WITH CHECK (public.has_permission('inventory.manage'::text));


--
-- Name: vendor_products vendor_products_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY vendor_products_select ON public.vendor_products FOR SELECT TO authenticated USING (public.can_view_inventory());


--
-- Name: vendor_products vendor_products_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY vendor_products_update ON public.vendor_products FOR UPDATE TO authenticated USING (public.has_permission('inventory.manage'::text)) WITH CHECK (public.has_permission('inventory.manage'::text));


--
-- Name: vendors; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.vendors ENABLE ROW LEVEL SECURITY;

--
-- Name: vendors vendors_admin_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY vendors_admin_delete ON public.vendors FOR DELETE TO authenticated USING (public.has_permission('inventory.manage'::text));


--
-- Name: vendors vendors_admin_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY vendors_admin_insert ON public.vendors FOR INSERT TO authenticated WITH CHECK (public.has_permission('inventory.manage'::text));


--
-- Name: vendors vendors_admin_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY vendors_admin_select ON public.vendors FOR SELECT TO authenticated USING (public.can_view_inventory());


--
-- Name: vendors vendors_admin_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY vendors_admin_update ON public.vendors FOR UPDATE TO authenticated USING (public.has_permission('inventory.manage'::text)) WITH CHECK (public.has_permission('inventory.manage'::text));


--
-- Name: SCHEMA public; Type: ACL; Schema: -; Owner: -
--

GRANT USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon;
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT USAGE ON SCHEMA public TO service_role;


--
-- Name: FUNCTION _check_payment_total(p_total numeric, p_new_paid numeric); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public._check_payment_total(p_total numeric, p_new_paid numeric) FROM PUBLIC;
GRANT ALL ON FUNCTION public._check_payment_total(p_total numeric, p_new_paid numeric) TO service_role;


--
-- Name: FUNCTION _count_targets(p_count_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public._count_targets(p_count_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public._count_targets(p_count_id uuid) TO service_role;


--
-- Name: FUNCTION _est_cost_per_base(p_product_id uuid, p_vendor_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public._est_cost_per_base(p_product_id uuid, p_vendor_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public._est_cost_per_base(p_product_id uuid, p_vendor_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public._est_cost_per_base(p_product_id uuid, p_vendor_id uuid) TO service_role;


--
-- Name: FUNCTION _fmt_num(p numeric); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public._fmt_num(p numeric) TO anon;
GRANT ALL ON FUNCTION public._fmt_num(p numeric) TO authenticated;
GRANT ALL ON FUNCTION public._fmt_num(p numeric) TO service_role;


--
-- Name: FUNCTION _format_base_qty(p_product_id uuid, p_base numeric); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public._format_base_qty(p_product_id uuid, p_base numeric) FROM PUBLIC;
GRANT ALL ON FUNCTION public._format_base_qty(p_product_id uuid, p_base numeric) TO authenticated;
GRANT ALL ON FUNCTION public._format_base_qty(p_product_id uuid, p_base numeric) TO service_role;


--
-- Name: FUNCTION _invoice_flag_candidates(p_invoice_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public._invoice_flag_candidates(p_invoice_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public._invoice_flag_candidates(p_invoice_id uuid) TO service_role;


--
-- Name: TABLE invoices; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.invoices TO anon;
GRANT ALL ON TABLE public.invoices TO authenticated;
GRANT ALL ON TABLE public.invoices TO service_role;


--
-- Name: FUNCTION _invoice_for_edit(p_invoice_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public._invoice_for_edit(p_invoice_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public._invoice_for_edit(p_invoice_id uuid) TO service_role;


--
-- Name: FUNCTION _invoice_legacy_po_sync(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public._invoice_legacy_po_sync() FROM PUBLIC;
GRANT ALL ON FUNCTION public._invoice_legacy_po_sync() TO service_role;


--
-- Name: FUNCTION _invoice_line_base(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public._invoice_line_base() FROM PUBLIC;
GRANT ALL ON FUNCTION public._invoice_line_base() TO service_role;


--
-- Name: FUNCTION _invoice_line_po_check(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public._invoice_line_po_check() FROM PUBLIC;
GRANT ALL ON FUNCTION public._invoice_line_po_check() TO service_role;


--
-- Name: FUNCTION _invoice_payment_rollup(p_invoice_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public._invoice_payment_rollup(p_invoice_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public._invoice_payment_rollup(p_invoice_id uuid) TO service_role;


--
-- Name: FUNCTION _invoice_po_link_sync(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public._invoice_po_link_sync() FROM PUBLIC;
GRANT ALL ON FUNCTION public._invoice_po_link_sync() TO service_role;


--
-- Name: FUNCTION _legacy_each_factor(p_product_id uuid, p_units_per_case integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public._legacy_each_factor(p_product_id uuid, p_units_per_case integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public._legacy_each_factor(p_product_id uuid, p_units_per_case integer) TO authenticated;
GRANT ALL ON FUNCTION public._legacy_each_factor(p_product_id uuid, p_units_per_case integer) TO service_role;


--
-- Name: FUNCTION _po_maybe_close(p_po_id uuid, p_email text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public._po_maybe_close(p_po_id uuid, p_email text) FROM PUBLIC;
GRANT ALL ON FUNCTION public._po_maybe_close(p_po_id uuid, p_email text) TO service_role;


--
-- Name: FUNCTION _po_set_draft_line(p_po_id uuid, p_product_id uuid, p_units numeric, p_unit_id uuid, p_manual boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public._po_set_draft_line(p_po_id uuid, p_product_id uuid, p_units numeric, p_unit_id uuid, p_manual boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public._po_set_draft_line(p_po_id uuid, p_product_id uuid, p_units numeric, p_unit_id uuid, p_manual boolean) TO service_role;


--
-- Name: FUNCTION _refresh_invoice_flags(p_invoice_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public._refresh_invoice_flags(p_invoice_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public._refresh_invoice_flags(p_invoice_id uuid) TO service_role;


--
-- Name: FUNCTION _routine_run_not_skipped(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public._routine_run_not_skipped() TO anon;
GRANT ALL ON FUNCTION public._routine_run_not_skipped() TO authenticated;
GRANT ALL ON FUNCTION public._routine_run_not_skipped() TO service_role;


--
-- Name: FUNCTION _site_balance(p_product uuid, p_location smallint, p_area uuid, p_condition text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public._site_balance(p_product uuid, p_location smallint, p_area uuid, p_condition text) FROM PUBLIC;
GRANT ALL ON FUNCTION public._site_balance(p_product uuid, p_location smallint, p_area uuid, p_condition text) TO service_role;


--
-- Name: FUNCTION _stock_actor(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public._stock_actor() FROM PUBLIC;
GRANT ALL ON FUNCTION public._stock_actor() TO authenticated;
GRANT ALL ON FUNCTION public._stock_actor() TO service_role;


--
-- Name: FUNCTION _unit_plural(p_name text, p_qty numeric); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public._unit_plural(p_name text, p_qty numeric) TO anon;
GRANT ALL ON FUNCTION public._unit_plural(p_name text, p_qty numeric) TO authenticated;
GRANT ALL ON FUNCTION public._unit_plural(p_name text, p_qty numeric) TO service_role;


--
-- Name: FUNCTION _validate_payment_fields(p_amount numeric, p_paid_on date, p_method text, p_reference text, p_notes text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public._validate_payment_fields(p_amount numeric, p_paid_on date, p_method text, p_reference text, p_notes text) FROM PUBLIC;
GRANT ALL ON FUNCTION public._validate_payment_fields(p_amount numeric, p_paid_on date, p_method text, p_reference text, p_notes text) TO service_role;


--
-- Name: FUNCTION add_purchase_order_line(p_po_id uuid, p_product_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.add_purchase_order_line(p_po_id uuid, p_product_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.add_purchase_order_line(p_po_id uuid, p_product_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.add_purchase_order_line(p_po_id uuid, p_product_id uuid) TO service_role;


--
-- Name: FUNCTION approve_invoice(p_invoice_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.approve_invoice(p_invoice_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.approve_invoice(p_invoice_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.approve_invoice(p_invoice_id uuid) TO service_role;


--
-- Name: FUNCTION approve_invoice_v2(p_invoice_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.approve_invoice_v2(p_invoice_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.approve_invoice_v2(p_invoice_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.approve_invoice_v2(p_invoice_id uuid) TO service_role;


--
-- Name: FUNCTION assert_permission(p_permission text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.assert_permission(p_permission text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.assert_permission(p_permission text) TO authenticated;
GRANT ALL ON FUNCTION public.assert_permission(p_permission text) TO service_role;


--
-- Name: FUNCTION assign_routine_run(p_run_id uuid, p_user_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.assign_routine_run(p_run_id uuid, p_user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.assign_routine_run(p_run_id uuid, p_user_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.assign_routine_run(p_run_id uuid, p_user_id uuid) TO service_role;


--
-- Name: FUNCTION assignable_staff(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.assignable_staff() FROM PUBLIC;
GRANT ALL ON FUNCTION public.assignable_staff() TO authenticated;
GRANT ALL ON FUNCTION public.assignable_staff() TO service_role;


--
-- Name: FUNCTION audit_row_change(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.audit_row_change() FROM PUBLIC;
GRANT ALL ON FUNCTION public.audit_row_change() TO service_role;


--
-- Name: FUNCTION bulk_update_products(p_product_ids uuid[], p_add_area_ids uuid[], p_remove_area_ids uuid[], p_locations jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.bulk_update_products(p_product_ids uuid[], p_add_area_ids uuid[], p_remove_area_ids uuid[], p_locations jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.bulk_update_products(p_product_ids uuid[], p_add_area_ids uuid[], p_remove_area_ids uuid[], p_locations jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.bulk_update_products(p_product_ids uuid[], p_add_area_ids uuid[], p_remove_area_ids uuid[], p_locations jsonb) TO service_role;


--
-- Name: FUNCTION can_view_inventory(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.can_view_inventory() TO anon;
GRANT ALL ON FUNCTION public.can_view_inventory() TO authenticated;
GRANT ALL ON FUNCTION public.can_view_inventory() TO service_role;


--
-- Name: FUNCTION cancel_order(p_po_id uuid, p_reason text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.cancel_order(p_po_id uuid, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.cancel_order(p_po_id uuid, p_reason text) TO authenticated;
GRANT ALL ON FUNCTION public.cancel_order(p_po_id uuid, p_reason text) TO service_role;


--
-- Name: FUNCTION change_stock_condition(p_product_id uuid, p_location_id smallint, p_area_id uuid, p_from text, p_to text, p_qty numeric, p_reason text, p_notes text, p_idempotency_key text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.change_stock_condition(p_product_id uuid, p_location_id smallint, p_area_id uuid, p_from text, p_to text, p_qty numeric, p_reason text, p_notes text, p_idempotency_key text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.change_stock_condition(p_product_id uuid, p_location_id smallint, p_area_id uuid, p_from text, p_to text, p_qty numeric, p_reason text, p_notes text, p_idempotency_key text) TO authenticated;
GRANT ALL ON FUNCTION public.change_stock_condition(p_product_id uuid, p_location_id smallint, p_area_id uuid, p_from text, p_to text, p_qty numeric, p_reason text, p_notes text, p_idempotency_key text) TO service_role;


--
-- Name: FUNCTION clear_vendor_ordering_credentials(p_vendor_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.clear_vendor_ordering_credentials(p_vendor_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.clear_vendor_ordering_credentials(p_vendor_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.clear_vendor_ordering_credentials(p_vendor_id uuid) TO service_role;


--
-- Name: FUNCTION close_line_short(p_line_id uuid, p_reason text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.close_line_short(p_line_id uuid, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.close_line_short(p_line_id uuid, p_reason text) TO authenticated;
GRANT ALL ON FUNCTION public.close_line_short(p_line_id uuid, p_reason text) TO service_role;


--
-- Name: FUNCTION close_purchase_order(p_po_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.close_purchase_order(p_po_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.close_purchase_order(p_po_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.close_purchase_order(p_po_id uuid) TO service_role;


--
-- Name: FUNCTION complete_purchase_order_ordering(p_po_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.complete_purchase_order_ordering(p_po_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.complete_purchase_order_ordering(p_po_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.complete_purchase_order_ordering(p_po_id uuid) TO service_role;


--
-- Name: FUNCTION confirm_not_duplicate(p_flag_id uuid, p_reason text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.confirm_not_duplicate(p_flag_id uuid, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.confirm_not_duplicate(p_flag_id uuid, p_reason text) TO authenticated;
GRANT ALL ON FUNCTION public.confirm_not_duplicate(p_flag_id uuid, p_reason text) TO service_role;


--
-- Name: FUNCTION count_review(p_count_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.count_review(p_count_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.count_review(p_count_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.count_review(p_count_id uuid) TO service_role;


--
-- Name: FUNCTION count_routines_assignee_trg(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.count_routines_assignee_trg() FROM PUBLIC;
GRANT ALL ON FUNCTION public.count_routines_assignee_trg() TO service_role;


--
-- Name: TABLE routine_runs; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.routine_runs TO anon;
GRANT ALL ON TABLE public.routine_runs TO authenticated;
GRANT ALL ON TABLE public.routine_runs TO service_role;


--
-- Name: FUNCTION create_due_routine_runs(p_location_id smallint); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.create_due_routine_runs(p_location_id smallint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.create_due_routine_runs(p_location_id smallint) TO service_role;


--
-- Name: FUNCTION create_invoice(p_vendor_id uuid, p_invoice_number text, p_invoice_date date, p_due_date date, p_total numeric, p_po_ids uuid[], p_notes text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.create_invoice(p_vendor_id uuid, p_invoice_number text, p_invoice_date date, p_due_date date, p_total numeric, p_po_ids uuid[], p_notes text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.create_invoice(p_vendor_id uuid, p_invoice_number text, p_invoice_date date, p_due_date date, p_total numeric, p_po_ids uuid[], p_notes text) TO authenticated;
GRANT ALL ON FUNCTION public.create_invoice(p_vendor_id uuid, p_invoice_number text, p_invoice_date date, p_due_date date, p_total numeric, p_po_ids uuid[], p_notes text) TO service_role;


--
-- Name: FUNCTION create_orders_from_suggestions(p_location smallint, p_lines jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.create_orders_from_suggestions(p_location smallint, p_lines jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.create_orders_from_suggestions(p_location smallint, p_lines jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.create_orders_from_suggestions(p_location smallint, p_lines jsonb) TO service_role;


--
-- Name: FUNCTION cron_create_routine_runs(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.cron_create_routine_runs() FROM PUBLIC;
GRANT ALL ON FUNCTION public.cron_create_routine_runs() TO service_role;


--
-- Name: FUNCTION cron_routine_reminders(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.cron_routine_reminders() FROM PUBLIC;
GRANT ALL ON FUNCTION public.cron_routine_reminders() TO service_role;


--
-- Name: FUNCTION default_organization_id(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.default_organization_id() TO anon;
GRANT ALL ON FUNCTION public.default_organization_id() TO authenticated;
GRANT ALL ON FUNCTION public.default_organization_id() TO service_role;


--
-- Name: FUNCTION delete_count(p_count_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.delete_count(p_count_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.delete_count(p_count_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.delete_count(p_count_id uuid) TO service_role;


--
-- Name: FUNCTION delete_inventory_count(p_count_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.delete_inventory_count(p_count_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.delete_inventory_count(p_count_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.delete_inventory_count(p_count_id uuid) TO service_role;


--
-- Name: FUNCTION delete_invoice_payment(p_payment_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.delete_invoice_payment(p_payment_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.delete_invoice_payment(p_payment_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.delete_invoice_payment(p_payment_id uuid) TO service_role;


--
-- Name: FUNCTION delete_product(p_product_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.delete_product(p_product_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.delete_product(p_product_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.delete_product(p_product_id uuid) TO service_role;


--
-- Name: FUNCTION delete_routine_run(p_run_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.delete_routine_run(p_run_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.delete_routine_run(p_run_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.delete_routine_run(p_run_id uuid) TO service_role;


--
-- Name: FUNCTION dispute_invoice(p_invoice_id uuid, p_reason text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.dispute_invoice(p_invoice_id uuid, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.dispute_invoice(p_invoice_id uuid, p_reason text) TO authenticated;
GRANT ALL ON FUNCTION public.dispute_invoice(p_invoice_id uuid, p_reason text) TO service_role;


--
-- Name: FUNCTION end_invoice_dispute(p_invoice_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.end_invoice_dispute(p_invoice_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.end_invoice_dispute(p_invoice_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.end_invoice_dispute(p_invoice_id uuid) TO service_role;


--
-- Name: FUNCTION ensure_routine_runs(p_location_id smallint); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.ensure_routine_runs(p_location_id smallint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.ensure_routine_runs(p_location_id smallint) TO authenticated;
GRANT ALL ON FUNCTION public.ensure_routine_runs(p_location_id smallint) TO service_role;


--
-- Name: FUNCTION finalize_count(p_count_id uuid, p_note text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.finalize_count(p_count_id uuid, p_note text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.finalize_count(p_count_id uuid, p_note text) TO authenticated;
GRANT ALL ON FUNCTION public.finalize_count(p_count_id uuid, p_note text) TO service_role;


--
-- Name: FUNCTION finalize_order_import(p_import_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.finalize_order_import(p_import_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.finalize_order_import(p_import_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.finalize_order_import(p_import_id uuid) TO service_role;


--
-- Name: FUNCTION find_auth_user_id(p_email text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.find_auth_user_id(p_email text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.find_auth_user_id(p_email text) TO authenticated;
GRANT ALL ON FUNCTION public.find_auth_user_id(p_email text) TO service_role;


--
-- Name: FUNCTION get_vendor_ordering_credentials(p_vendor_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.get_vendor_ordering_credentials(p_vendor_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.get_vendor_ordering_credentials(p_vendor_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.get_vendor_ordering_credentials(p_vendor_id uuid) TO service_role;


--
-- Name: FUNCTION has_permission(p_permission text); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.has_permission(p_permission text) TO anon;
GRANT ALL ON FUNCTION public.has_permission(p_permission text) TO authenticated;
GRANT ALL ON FUNCTION public.has_permission(p_permission text) TO service_role;


--
-- Name: FUNCTION has_permission_at(p_permission text, p_location_id smallint); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.has_permission_at(p_permission text, p_location_id smallint) TO anon;
GRANT ALL ON FUNCTION public.has_permission_at(p_permission text, p_location_id smallint) TO authenticated;
GRANT ALL ON FUNCTION public.has_permission_at(p_permission text, p_location_id smallint) TO service_role;


--
-- Name: FUNCTION inventory_assert_admin(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.inventory_assert_admin() FROM PUBLIC;
GRANT ALL ON FUNCTION public.inventory_assert_admin() TO authenticated;
GRANT ALL ON FUNCTION public.inventory_assert_admin() TO service_role;


--
-- Name: FUNCTION inventory_groups_rename_products(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.inventory_groups_rename_products() TO anon;
GRANT ALL ON FUNCTION public.inventory_groups_rename_products() TO authenticated;
GRANT ALL ON FUNCTION public.inventory_groups_rename_products() TO service_role;


--
-- Name: FUNCTION inventory_subcategories_fill_code(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.inventory_subcategories_fill_code() TO anon;
GRANT ALL ON FUNCTION public.inventory_subcategories_fill_code() TO authenticated;
GRANT ALL ON FUNCTION public.inventory_subcategories_fill_code() TO service_role;


--
-- Name: FUNCTION inventory_touch_updated_at(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.inventory_touch_updated_at() TO anon;
GRANT ALL ON FUNCTION public.inventory_touch_updated_at() TO authenticated;
GRANT ALL ON FUNCTION public.inventory_touch_updated_at() TO service_role;


--
-- Name: FUNCTION invoice_payment_history(p_invoice_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.invoice_payment_history(p_invoice_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.invoice_payment_history(p_invoice_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.invoice_payment_history(p_invoice_id uuid) TO service_role;


--
-- Name: FUNCTION is_admin(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC;
GRANT ALL ON FUNCTION public.is_admin() TO anon;
GRANT ALL ON FUNCTION public.is_admin() TO authenticated;
GRANT ALL ON FUNCTION public.is_admin() TO service_role;


--
-- Name: FUNCTION is_assignable_staff(p_user_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.is_assignable_staff(p_user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.is_assignable_staff(p_user_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.is_assignable_staff(p_user_id uuid) TO service_role;


--
-- Name: FUNCTION link_invoice_po(p_invoice_id uuid, p_po_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.link_invoice_po(p_invoice_id uuid, p_po_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.link_invoice_po(p_invoice_id uuid, p_po_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.link_invoice_po(p_invoice_id uuid, p_po_id uuid) TO service_role;


--
-- Name: FUNCTION log_staff_password_reset(p_user_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.log_staff_password_reset(p_user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.log_staff_password_reset(p_user_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.log_staff_password_reset(p_user_id uuid) TO service_role;


--
-- Name: FUNCTION mirror_admin_user_role(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.mirror_admin_user_role() TO anon;
GRANT ALL ON FUNCTION public.mirror_admin_user_role() TO authenticated;
GRANT ALL ON FUNCTION public.mirror_admin_user_role() TO service_role;


--
-- Name: FUNCTION mirror_admin_user_to_person(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.mirror_admin_user_to_person() TO anon;
GRANT ALL ON FUNCTION public.mirror_admin_user_to_person() TO authenticated;
GRANT ALL ON FUNCTION public.mirror_admin_user_to_person() TO service_role;


--
-- Name: FUNCTION my_staff_profile(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.my_staff_profile() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_staff_profile() TO authenticated;
GRANT ALL ON FUNCTION public.my_staff_profile() TO service_role;


--
-- Name: FUNCTION order_suggestions(p_location smallint); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.order_suggestions(p_location smallint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.order_suggestions(p_location smallint) TO authenticated;
GRANT ALL ON FUNCTION public.order_suggestions(p_location smallint) TO service_role;


--
-- Name: FUNCTION place_order(p_po_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.place_order(p_po_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.place_order(p_po_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.place_order(p_po_id uuid) TO service_role;


--
-- Name: FUNCTION product_locations_rollup_status(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.product_locations_rollup_status() TO anon;
GRANT ALL ON FUNCTION public.product_locations_rollup_status() TO authenticated;
GRANT ALL ON FUNCTION public.product_locations_rollup_status() TO service_role;


--
-- Name: FUNCTION product_locations_sync_target(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.product_locations_sync_target() TO anon;
GRANT ALL ON FUNCTION public.product_locations_sync_target() TO authenticated;
GRANT ALL ON FUNCTION public.product_locations_sync_target() TO service_role;


--
-- Name: FUNCTION products_push_status_to_locations(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.products_push_status_to_locations() TO anon;
GRANT ALL ON FUNCTION public.products_push_status_to_locations() TO authenticated;
GRANT ALL ON FUNCTION public.products_push_status_to_locations() TO service_role;


--
-- Name: FUNCTION products_sync_category(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.products_sync_category() TO anon;
GRANT ALL ON FUNCTION public.products_sync_category() TO authenticated;
GRANT ALL ON FUNCTION public.products_sync_category() TO service_role;


--
-- Name: FUNCTION products_sync_vendor_name(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.products_sync_vendor_name() FROM PUBLIC;
GRANT ALL ON FUNCTION public.products_sync_vendor_name() TO service_role;


--
-- Name: FUNCTION products_track_vendor(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.products_track_vendor() FROM PUBLIC;
GRANT ALL ON FUNCTION public.products_track_vendor() TO service_role;


--
-- Name: FUNCTION purchase_order_line_set_order_unit(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.purchase_order_line_set_order_unit() FROM PUBLIC;
GRANT ALL ON FUNCTION public.purchase_order_line_set_order_unit() TO service_role;


--
-- Name: FUNCTION purchase_order_lines_set_vendor(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.purchase_order_lines_set_vendor() FROM PUBLIC;
GRANT ALL ON FUNCTION public.purchase_order_lines_set_vendor() TO service_role;


--
-- Name: FUNCTION record_invoice_payment(p_invoice_id uuid, p_amount numeric, p_paid_on date, p_method text, p_reference text, p_notes text, p_idempotency_key text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.record_invoice_payment(p_invoice_id uuid, p_amount numeric, p_paid_on date, p_method text, p_reference text, p_notes text, p_idempotency_key text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_invoice_payment(p_invoice_id uuid, p_amount numeric, p_paid_on date, p_method text, p_reference text, p_notes text, p_idempotency_key text) TO authenticated;
GRANT ALL ON FUNCTION public.record_invoice_payment(p_invoice_id uuid, p_amount numeric, p_paid_on date, p_method text, p_reference text, p_notes text, p_idempotency_key text) TO service_role;


--
-- Name: FUNCTION record_line_not_received(p_line_id uuid, p_reason text, p_note text, p_at timestamp with time zone); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.record_line_not_received(p_line_id uuid, p_reason text, p_note text, p_at timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_line_not_received(p_line_id uuid, p_reason text, p_note text, p_at timestamp with time zone) TO authenticated;
GRANT ALL ON FUNCTION public.record_line_not_received(p_line_id uuid, p_reason text, p_note text, p_at timestamp with time zone) TO service_role;


--
-- Name: FUNCTION record_order_line(p_line_id uuid, p_qty integer, p_unit text, p_ordered_at timestamp with time zone, p_notes text, p_not_ordered_reason text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.record_order_line(p_line_id uuid, p_qty integer, p_unit text, p_ordered_at timestamp with time zone, p_notes text, p_not_ordered_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_order_line(p_line_id uuid, p_qty integer, p_unit text, p_ordered_at timestamp with time zone, p_notes text, p_not_ordered_reason text) TO authenticated;
GRANT ALL ON FUNCTION public.record_order_line(p_line_id uuid, p_qty integer, p_unit text, p_ordered_at timestamp with time zone, p_notes text, p_not_ordered_reason text) TO service_role;


--
-- Name: FUNCTION record_receipt(p_po_id uuid, p_idempotency_key text, p_lines jsonb, p_received_at timestamp with time zone, p_notes text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.record_receipt(p_po_id uuid, p_idempotency_key text, p_lines jsonb, p_received_at timestamp with time zone, p_notes text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_receipt(p_po_id uuid, p_idempotency_key text, p_lines jsonb, p_received_at timestamp with time zone, p_notes text) TO authenticated;
GRANT ALL ON FUNCTION public.record_receipt(p_po_id uuid, p_idempotency_key text, p_lines jsonb, p_received_at timestamp with time zone, p_notes text) TO service_role;


--
-- Name: FUNCTION record_receipt_line(p_line_id uuid, p_qty integer, p_received_at timestamp with time zone); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.record_receipt_line(p_line_id uuid, p_qty integer, p_received_at timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_receipt_line(p_line_id uuid, p_qty integer, p_received_at timestamp with time zone) TO authenticated;
GRANT ALL ON FUNCTION public.record_receipt_line(p_line_id uuid, p_qty integer, p_received_at timestamp with time zone) TO service_role;


--
-- Name: FUNCTION record_stock_movement(p_product_id uuid, p_location_id smallint, p_area_id uuid, p_type text, p_qty numeric, p_reason text, p_notes text, p_condition text, p_lot_id uuid, p_occurred_at timestamp with time zone, p_idempotency_key text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.record_stock_movement(p_product_id uuid, p_location_id smallint, p_area_id uuid, p_type text, p_qty numeric, p_reason text, p_notes text, p_condition text, p_lot_id uuid, p_occurred_at timestamp with time zone, p_idempotency_key text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_stock_movement(p_product_id uuid, p_location_id smallint, p_area_id uuid, p_type text, p_qty numeric, p_reason text, p_notes text, p_condition text, p_lot_id uuid, p_occurred_at timestamp with time zone, p_idempotency_key text) TO authenticated;
GRANT ALL ON FUNCTION public.record_stock_movement(p_product_id uuid, p_location_id smallint, p_area_id uuid, p_type text, p_qty numeric, p_reason text, p_notes text, p_condition text, p_lot_id uuid, p_occurred_at timestamp with time zone, p_idempotency_key text) TO service_role;


--
-- Name: FUNCTION record_stock_transfer(p_product_id uuid, p_from_location smallint, p_from_area uuid, p_to_location smallint, p_to_area uuid, p_qty numeric, p_notes text, p_idempotency_key text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.record_stock_transfer(p_product_id uuid, p_from_location smallint, p_from_area uuid, p_to_location smallint, p_to_area uuid, p_qty numeric, p_notes text, p_idempotency_key text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_stock_transfer(p_product_id uuid, p_from_location smallint, p_from_area uuid, p_to_location smallint, p_to_area uuid, p_qty numeric, p_notes text, p_idempotency_key text) TO authenticated;
GRANT ALL ON FUNCTION public.record_stock_transfer(p_product_id uuid, p_from_location smallint, p_from_area uuid, p_to_location smallint, p_to_area uuid, p_qty numeric, p_notes text, p_idempotency_key text) TO service_role;


--
-- Name: FUNCTION refresh_invoice_flags(p_invoice_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.refresh_invoice_flags(p_invoice_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.refresh_invoice_flags(p_invoice_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.refresh_invoice_flags(p_invoice_id uuid) TO service_role;


--
-- Name: FUNCTION remove_discontinued_from_open_orders(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.remove_discontinued_from_open_orders() FROM PUBLIC;
GRANT ALL ON FUNCTION public.remove_discontinued_from_open_orders() TO service_role;


--
-- Name: FUNCTION remove_purchase_order_line(p_line_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.remove_purchase_order_line(p_line_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.remove_purchase_order_line(p_line_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.remove_purchase_order_line(p_line_id uuid) TO service_role;


--
-- Name: FUNCTION reopen_count(p_count_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.reopen_count(p_count_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.reopen_count(p_count_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.reopen_count(p_count_id uuid) TO service_role;


--
-- Name: FUNCTION reopen_invoice(p_invoice_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.reopen_invoice(p_invoice_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.reopen_invoice(p_invoice_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.reopen_invoice(p_invoice_id uuid) TO service_role;


--
-- Name: FUNCTION reopen_invoice_flag(p_flag_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.reopen_invoice_flag(p_flag_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.reopen_invoice_flag(p_flag_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.reopen_invoice_flag(p_flag_id uuid) TO service_role;


--
-- Name: FUNCTION reopen_purchase_order(p_po_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.reopen_purchase_order(p_po_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.reopen_purchase_order(p_po_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.reopen_purchase_order(p_po_id uuid) TO service_role;


--
-- Name: FUNCTION reopen_purchase_order_ordering(p_po_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.reopen_purchase_order_ordering(p_po_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.reopen_purchase_order_ordering(p_po_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.reopen_purchase_order_ordering(p_po_id uuid) TO service_role;


--
-- Name: FUNCTION resolve_invoice_flag(p_flag_id uuid, p_note text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.resolve_invoice_flag(p_flag_id uuid, p_note text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.resolve_invoice_flag(p_flag_id uuid, p_note text) TO authenticated;
GRANT ALL ON FUNCTION public.resolve_invoice_flag(p_flag_id uuid, p_note text) TO service_role;


--
-- Name: FUNCTION routine_check_list(p_run_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.routine_check_list(p_run_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.routine_check_list(p_run_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.routine_check_list(p_run_id uuid) TO service_role;


--
-- Name: TABLE count_routines; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.count_routines TO anon;
GRANT ALL ON TABLE public.count_routines TO authenticated;
GRANT ALL ON TABLE public.count_routines TO service_role;


--
-- Name: FUNCTION routine_runs_on(p_routine public.count_routines, p_day date); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.routine_runs_on(p_routine public.count_routines, p_day date) TO anon;
GRANT ALL ON FUNCTION public.routine_runs_on(p_routine public.count_routines, p_day date) TO authenticated;
GRANT ALL ON FUNCTION public.routine_runs_on(p_routine public.count_routines, p_day date) TO service_role;


--
-- Name: FUNCTION run_routine_check(p_run_id uuid, p_items jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.run_routine_check(p_run_id uuid, p_items jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.run_routine_check(p_run_id uuid, p_items jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.run_routine_check(p_run_id uuid, p_items jsonb) TO service_role;


--
-- Name: FUNCTION save_count_line_v2(p_line_id uuid, p_qty_base numeric, p_entry jsonb, p_expected_version integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.save_count_line_v2(p_line_id uuid, p_qty_base numeric, p_entry jsonb, p_expected_version integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.save_count_line_v2(p_line_id uuid, p_qty_base numeric, p_entry jsonb, p_expected_version integer) TO authenticated;
GRANT ALL ON FUNCTION public.save_count_line_v2(p_line_id uuid, p_qty_base numeric, p_entry jsonb, p_expected_version integer) TO service_role;


--
-- Name: FUNCTION save_location(p_id smallint, p_name text, p_address text, p_phone text, p_is_active boolean, p_timezone text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.save_location(p_id smallint, p_name text, p_address text, p_phone text, p_is_active boolean, p_timezone text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.save_location(p_id smallint, p_name text, p_address text, p_phone text, p_is_active boolean, p_timezone text) TO authenticated;
GRANT ALL ON FUNCTION public.save_location(p_id smallint, p_name text, p_address text, p_phone text, p_is_active boolean, p_timezone text) TO service_role;


--
-- Name: FUNCTION save_person_access(p_user_id uuid, p_display_name text, p_is_active boolean, p_assignments jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.save_person_access(p_user_id uuid, p_display_name text, p_is_active boolean, p_assignments jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.save_person_access(p_user_id uuid, p_display_name text, p_is_active boolean, p_assignments jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.save_person_access(p_user_id uuid, p_display_name text, p_is_active boolean, p_assignments jsonb) TO service_role;


--
-- Name: FUNCTION save_staff_role(p_key text, p_name text, p_description text, p_permissions text[]); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.save_staff_role(p_key text, p_name text, p_description text, p_permissions text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.save_staff_role(p_key text, p_name text, p_description text, p_permissions text[]) TO authenticated;
GRANT ALL ON FUNCTION public.save_staff_role(p_key text, p_name text, p_description text, p_permissions text[]) TO service_role;


--
-- Name: FUNCTION save_staff_user(p_user_id uuid, p_display_name text, p_is_active boolean, p_roles text[]); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.save_staff_user(p_user_id uuid, p_display_name text, p_is_active boolean, p_roles text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.save_staff_user(p_user_id uuid, p_display_name text, p_is_active boolean, p_roles text[]) TO authenticated;
GRANT ALL ON FUNCTION public.save_staff_user(p_user_id uuid, p_display_name text, p_is_active boolean, p_roles text[]) TO service_role;


--
-- Name: FUNCTION save_vendor_contacts(p_vendor_id uuid, p_contacts jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.save_vendor_contacts(p_vendor_id uuid, p_contacts jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.save_vendor_contacts(p_vendor_id uuid, p_contacts jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.save_vendor_contacts(p_vendor_id uuid, p_contacts jsonb) TO service_role;


--
-- Name: FUNCTION set_count_cutoff(p_count_id uuid, p_cutoff timestamp with time zone); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.set_count_cutoff(p_count_id uuid, p_cutoff timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_count_cutoff(p_count_id uuid, p_cutoff timestamp with time zone) TO authenticated;
GRANT ALL ON FUNCTION public.set_count_cutoff(p_count_id uuid, p_cutoff timestamp with time zone) TO service_role;


--
-- Name: FUNCTION set_inventory_count_line(p_line_id uuid, p_on_hand integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.set_inventory_count_line(p_line_id uuid, p_on_hand integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_inventory_count_line(p_line_id uuid, p_on_hand integer) TO authenticated;
GRANT ALL ON FUNCTION public.set_inventory_count_line(p_line_id uuid, p_on_hand integer) TO service_role;


--
-- Name: FUNCTION set_invoice_scheduled(p_invoice_id uuid, p_scheduled boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.set_invoice_scheduled(p_invoice_id uuid, p_scheduled boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_invoice_scheduled(p_invoice_id uuid, p_scheduled boolean) TO authenticated;
GRANT ALL ON FUNCTION public.set_invoice_scheduled(p_invoice_id uuid, p_scheduled boolean) TO service_role;


--
-- Name: FUNCTION set_po_draft_line(p_po_id uuid, p_product_id uuid, p_units numeric, p_unit_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.set_po_draft_line(p_po_id uuid, p_product_id uuid, p_units numeric, p_unit_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_po_draft_line(p_po_id uuid, p_product_id uuid, p_units numeric, p_unit_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.set_po_draft_line(p_po_id uuid, p_product_id uuid, p_units numeric, p_unit_id uuid) TO service_role;


--
-- Name: FUNCTION set_routine_assignment(p_routine_id uuid, p_due_on date, p_user_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.set_routine_assignment(p_routine_id uuid, p_due_on date, p_user_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_routine_assignment(p_routine_id uuid, p_due_on date, p_user_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.set_routine_assignment(p_routine_id uuid, p_due_on date, p_user_id uuid) TO service_role;


--
-- Name: FUNCTION set_staff_role_archived(p_key text, p_archived boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.set_staff_role_archived(p_key text, p_archived boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_staff_role_archived(p_key text, p_archived boolean) TO authenticated;
GRANT ALL ON FUNCTION public.set_staff_role_archived(p_key text, p_archived boolean) TO service_role;


--
-- Name: FUNCTION set_updated_at(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.set_updated_at() TO anon;
GRANT ALL ON FUNCTION public.set_updated_at() TO authenticated;
GRANT ALL ON FUNCTION public.set_updated_at() TO service_role;


--
-- Name: FUNCTION set_vendor_ordering_credentials(p_vendor_id uuid, p_username text, p_password text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.set_vendor_ordering_credentials(p_vendor_id uuid, p_username text, p_password text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_vendor_ordering_credentials(p_vendor_id uuid, p_username text, p_password text) TO authenticated;
GRANT ALL ON FUNCTION public.set_vendor_ordering_credentials(p_vendor_id uuid, p_username text, p_password text) TO service_role;


--
-- Name: FUNCTION staff_display_names(p_emails text[]); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.staff_display_names(p_emails text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.staff_display_names(p_emails text[]) TO authenticated;
GRANT ALL ON FUNCTION public.staff_display_names(p_emails text[]) TO service_role;


--
-- Name: FUNCTION start_count_v2(p_location_id smallint, p_scope text, p_area_ids uuid[], p_category_ids smallint[], p_routine_run_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.start_count_v2(p_location_id smallint, p_scope text, p_area_ids uuid[], p_category_ids smallint[], p_routine_run_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.start_count_v2(p_location_id smallint, p_scope text, p_area_ids uuid[], p_category_ids smallint[], p_routine_run_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.start_count_v2(p_location_id smallint, p_scope text, p_area_ids uuid[], p_category_ids smallint[], p_routine_run_id uuid) TO service_role;


--
-- Name: FUNCTION start_inventory_count(p_location_id smallint, p_count_date date); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.start_inventory_count(p_location_id smallint, p_count_date date) FROM PUBLIC;
GRANT ALL ON FUNCTION public.start_inventory_count(p_location_id smallint, p_count_date date) TO authenticated;
GRANT ALL ON FUNCTION public.start_inventory_count(p_location_id smallint, p_count_date date) TO service_role;


--
-- Name: FUNCTION submit_inventory_count(p_count_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.submit_inventory_count(p_count_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.submit_inventory_count(p_count_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.submit_inventory_count(p_count_id uuid) TO service_role;


--
-- Name: FUNCTION suggest_subcategory_code(p_name text, p_exclude integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.suggest_subcategory_code(p_name text, p_exclude integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.suggest_subcategory_code(p_name text, p_exclude integer) TO authenticated;
GRANT ALL ON FUNCTION public.suggest_subcategory_code(p_name text, p_exclude integer) TO service_role;


--
-- Name: FUNCTION unlink_invoice_po(p_invoice_id uuid, p_po_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.unlink_invoice_po(p_invoice_id uuid, p_po_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.unlink_invoice_po(p_invoice_id uuid, p_po_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.unlink_invoice_po(p_invoice_id uuid, p_po_id uuid) TO service_role;


--
-- Name: FUNCTION update_inventory_count(p_count_id uuid, p_count_date date, p_notes text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.update_inventory_count(p_count_id uuid, p_count_date date, p_notes text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_inventory_count(p_count_id uuid, p_count_date date, p_notes text) TO authenticated;
GRANT ALL ON FUNCTION public.update_inventory_count(p_count_id uuid, p_count_date date, p_notes text) TO service_role;


--
-- Name: FUNCTION update_inventory_settings(p_tolerance_pct numeric, p_tolerance_abs numeric); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.update_inventory_settings(p_tolerance_pct numeric, p_tolerance_abs numeric) FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_inventory_settings(p_tolerance_pct numeric, p_tolerance_abs numeric) TO authenticated;
GRANT ALL ON FUNCTION public.update_inventory_settings(p_tolerance_pct numeric, p_tolerance_abs numeric) TO service_role;


--
-- Name: FUNCTION update_invoice_payment(p_payment_id uuid, p_amount numeric, p_paid_on date, p_method text, p_reference text, p_notes text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.update_invoice_payment(p_payment_id uuid, p_amount numeric, p_paid_on date, p_method text, p_reference text, p_notes text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_invoice_payment(p_payment_id uuid, p_amount numeric, p_paid_on date, p_method text, p_reference text, p_notes text) TO authenticated;
GRANT ALL ON FUNCTION public.update_invoice_payment(p_payment_id uuid, p_amount numeric, p_paid_on date, p_method text, p_reference text, p_notes text) TO service_role;


--
-- Name: FUNCTION update_invoice_v2_fields(p_invoice_id uuid, p_due_date date, p_freight numeric, p_credits numeric, p_tolerance_pct numeric, p_tolerance_abs numeric); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.update_invoice_v2_fields(p_invoice_id uuid, p_due_date date, p_freight numeric, p_credits numeric, p_tolerance_pct numeric, p_tolerance_abs numeric) FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_invoice_v2_fields(p_invoice_id uuid, p_due_date date, p_freight numeric, p_credits numeric, p_tolerance_pct numeric, p_tolerance_abs numeric) TO authenticated;
GRANT ALL ON FUNCTION public.update_invoice_v2_fields(p_invoice_id uuid, p_due_date date, p_freight numeric, p_credits numeric, p_tolerance_pct numeric, p_tolerance_abs numeric) TO service_role;


--
-- Name: FUNCTION update_purchase_order_notes(p_po_id uuid, p_notes text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.update_purchase_order_notes(p_po_id uuid, p_notes text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.update_purchase_order_notes(p_po_id uuid, p_notes text) TO authenticated;
GRANT ALL ON FUNCTION public.update_purchase_order_notes(p_po_id uuid, p_notes text) TO service_role;


--
-- Name: FUNCTION vendors_drop_stale_credentials(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.vendors_drop_stale_credentials() FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendors_drop_stale_credentials() TO service_role;


--
-- Name: FUNCTION vendors_propagate_name(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.vendors_propagate_name() FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendors_propagate_name() TO service_role;


--
-- Name: FUNCTION void_invoice(p_invoice_id uuid, p_reason text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.void_invoice(p_invoice_id uuid, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.void_invoice(p_invoice_id uuid, p_reason text) TO authenticated;
GRANT ALL ON FUNCTION public.void_invoice(p_invoice_id uuid, p_reason text) TO service_role;


--
-- Name: TABLE admin_user_roles; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.admin_user_roles TO anon;
GRANT ALL ON TABLE public.admin_user_roles TO authenticated;
GRANT ALL ON TABLE public.admin_user_roles TO service_role;


--
-- Name: TABLE admin_users; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.admin_users TO anon;
GRANT ALL ON TABLE public.admin_users TO authenticated;
GRANT ALL ON TABLE public.admin_users TO service_role;


--
-- Name: TABLE artist_genres; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.artist_genres TO anon;
GRANT ALL ON TABLE public.artist_genres TO authenticated;
GRANT ALL ON TABLE public.artist_genres TO service_role;


--
-- Name: TABLE artists; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.artists TO anon;
GRANT ALL ON TABLE public.artists TO authenticated;
GRANT ALL ON TABLE public.artists TO service_role;


--
-- Name: TABLE audit_log; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,REFERENCES,TRIGGER,MAINTAIN ON TABLE public.audit_log TO anon;
GRANT SELECT,REFERENCES,TRIGGER,MAINTAIN ON TABLE public.audit_log TO authenticated;
GRANT ALL ON TABLE public.audit_log TO service_role;


--
-- Name: SEQUENCE audit_log_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.audit_log_id_seq TO anon;
GRANT ALL ON SEQUENCE public.audit_log_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.audit_log_id_seq TO service_role;


--
-- Name: TABLE event_artists; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.event_artists TO anon;
GRANT ALL ON TABLE public.event_artists TO authenticated;
GRANT ALL ON TABLE public.event_artists TO service_role;


--
-- Name: TABLE event_occurrence_overrides; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.event_occurrence_overrides TO anon;
GRANT ALL ON TABLE public.event_occurrence_overrides TO authenticated;
GRANT ALL ON TABLE public.event_occurrence_overrides TO service_role;


--
-- Name: TABLE event_types; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.event_types TO anon;
GRANT ALL ON TABLE public.event_types TO authenticated;
GRANT ALL ON TABLE public.event_types TO service_role;


--
-- Name: SEQUENCE event_types_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.event_types_id_seq TO anon;
GRANT ALL ON SEQUENCE public.event_types_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.event_types_id_seq TO service_role;


--
-- Name: TABLE events; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.events TO anon;
GRANT ALL ON TABLE public.events TO authenticated;
GRANT ALL ON TABLE public.events TO service_role;


--
-- Name: TABLE genres; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.genres TO anon;
GRANT ALL ON TABLE public.genres TO authenticated;
GRANT ALL ON TABLE public.genres TO service_role;


--
-- Name: SEQUENCE genres_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.genres_id_seq TO anon;
GRANT ALL ON SEQUENCE public.genres_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.genres_id_seq TO service_role;


--
-- Name: TABLE inventory_categories; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.inventory_categories TO anon;
GRANT ALL ON TABLE public.inventory_categories TO authenticated;
GRANT ALL ON TABLE public.inventory_categories TO service_role;


--
-- Name: SEQUENCE inventory_categories_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.inventory_categories_id_seq TO anon;
GRANT ALL ON SEQUENCE public.inventory_categories_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.inventory_categories_id_seq TO service_role;


--
-- Name: TABLE inventory_count_entries; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.inventory_count_entries TO anon;
GRANT ALL ON TABLE public.inventory_count_entries TO authenticated;
GRANT ALL ON TABLE public.inventory_count_entries TO service_role;


--
-- Name: TABLE inventory_count_lines; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.inventory_count_lines TO service_role;
GRANT SELECT ON TABLE public.inventory_count_lines TO authenticated;


--
-- Name: TABLE inventory_counts; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.inventory_counts TO service_role;
GRANT SELECT ON TABLE public.inventory_counts TO authenticated;


--
-- Name: TABLE inventory_settings; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE public.inventory_settings TO authenticated;
GRANT ALL ON TABLE public.inventory_settings TO service_role;


--
-- Name: TABLE inventory_subcategories; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.inventory_subcategories TO anon;
GRANT ALL ON TABLE public.inventory_subcategories TO authenticated;
GRANT ALL ON TABLE public.inventory_subcategories TO service_role;


--
-- Name: SEQUENCE inventory_subcategories_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.inventory_subcategories_id_seq TO anon;
GRANT ALL ON SEQUENCE public.inventory_subcategories_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.inventory_subcategories_id_seq TO service_role;


--
-- Name: TABLE invoice_files; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE public.invoice_files TO authenticated;
GRANT ALL ON TABLE public.invoice_files TO service_role;


--
-- Name: TABLE invoice_flags; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE public.invoice_flags TO authenticated;
GRANT ALL ON TABLE public.invoice_flags TO service_role;


--
-- Name: TABLE invoice_lines; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.invoice_lines TO anon;
GRANT ALL ON TABLE public.invoice_lines TO authenticated;
GRANT ALL ON TABLE public.invoice_lines TO service_role;


--
-- Name: TABLE invoice_purchase_orders; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE public.invoice_purchase_orders TO authenticated;
GRANT ALL ON TABLE public.invoice_purchase_orders TO service_role;


--
-- Name: TABLE po_receipt_lines; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.po_receipt_lines TO anon;
GRANT ALL ON TABLE public.po_receipt_lines TO authenticated;
GRANT ALL ON TABLE public.po_receipt_lines TO service_role;


--
-- Name: TABLE purchase_order_lines; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.purchase_order_lines TO service_role;
GRANT SELECT ON TABLE public.purchase_order_lines TO authenticated;


--
-- Name: TABLE purchase_orders; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.purchase_orders TO service_role;
GRANT SELECT ON TABLE public.purchase_orders TO authenticated;


--
-- Name: TABLE po_line_status; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.po_line_status TO authenticated;
GRANT ALL ON TABLE public.po_line_status TO service_role;


--
-- Name: TABLE invoice_match; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.invoice_match TO authenticated;
GRANT ALL ON TABLE public.invoice_match TO service_role;


--
-- Name: TABLE invoice_payments; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE public.invoice_payments TO authenticated;
GRANT ALL ON TABLE public.invoice_payments TO service_role;


--
-- Name: TABLE po_receipts; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.po_receipts TO anon;
GRANT ALL ON TABLE public.po_receipts TO authenticated;
GRANT ALL ON TABLE public.po_receipts TO service_role;


--
-- Name: TABLE product_price_history; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.product_price_history TO anon;
GRANT ALL ON TABLE public.product_price_history TO authenticated;
GRANT ALL ON TABLE public.product_price_history TO service_role;


--
-- Name: TABLE item_cost_per_base; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.item_cost_per_base TO authenticated;
GRANT ALL ON TABLE public.item_cost_per_base TO service_role;


--
-- Name: TABLE item_storage_areas; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.item_storage_areas TO anon;
GRANT ALL ON TABLE public.item_storage_areas TO authenticated;
GRANT ALL ON TABLE public.item_storage_areas TO service_role;


--
-- Name: TABLE item_units; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.item_units TO anon;
GRANT ALL ON TABLE public.item_units TO authenticated;
GRANT ALL ON TABLE public.item_units TO service_role;


--
-- Name: TABLE locations; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.locations TO service_role;
GRANT SELECT ON TABLE public.locations TO authenticated;


--
-- Name: SEQUENCE locations_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.locations_id_seq TO anon;
GRANT ALL ON SEQUENCE public.locations_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.locations_id_seq TO service_role;


--
-- Name: TABLE order_import_lines; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.order_import_lines TO anon;
GRANT ALL ON TABLE public.order_import_lines TO authenticated;
GRANT ALL ON TABLE public.order_import_lines TO service_role;


--
-- Name: TABLE order_imports; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.order_imports TO anon;
GRANT ALL ON TABLE public.order_imports TO authenticated;
GRANT ALL ON TABLE public.order_imports TO service_role;


--
-- Name: TABLE organizations; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.organizations TO anon;
GRANT ALL ON TABLE public.organizations TO authenticated;
GRANT ALL ON TABLE public.organizations TO service_role;


--
-- Name: TABLE people; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.people TO anon;
GRANT ALL ON TABLE public.people TO authenticated;
GRANT ALL ON TABLE public.people TO service_role;


--
-- Name: TABLE person_locations; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.person_locations TO anon;
GRANT ALL ON TABLE public.person_locations TO authenticated;
GRANT ALL ON TABLE public.person_locations TO service_role;


--
-- Name: TABLE person_roles; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.person_roles TO anon;
GRANT ALL ON TABLE public.person_roles TO authenticated;
GRANT ALL ON TABLE public.person_roles TO service_role;


--
-- Name: TABLE product_locations; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.product_locations TO service_role;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.product_locations TO authenticated;


--
-- Name: TABLE product_vendor_history; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.product_vendor_history TO anon;
GRANT ALL ON TABLE public.product_vendor_history TO authenticated;
GRANT ALL ON TABLE public.product_vendor_history TO service_role;


--
-- Name: TABLE products; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.products TO service_role;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.products TO authenticated;


--
-- Name: SEQUENCE purchase_orders_order_number_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.purchase_orders_order_number_seq TO anon;
GRANT ALL ON SEQUENCE public.purchase_orders_order_number_seq TO authenticated;
GRANT ALL ON SEQUENCE public.purchase_orders_order_number_seq TO service_role;


--
-- Name: TABLE routine_assignments; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.routine_assignments TO anon;
GRANT ALL ON TABLE public.routine_assignments TO authenticated;
GRANT ALL ON TABLE public.routine_assignments TO service_role;


--
-- Name: TABLE routine_check_items; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.routine_check_items TO anon;
GRANT ALL ON TABLE public.routine_check_items TO authenticated;
GRANT ALL ON TABLE public.routine_check_items TO service_role;


--
-- Name: TABLE staff_permissions; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.staff_permissions TO anon;
GRANT ALL ON TABLE public.staff_permissions TO authenticated;
GRANT ALL ON TABLE public.staff_permissions TO service_role;


--
-- Name: TABLE staff_role_permissions; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.staff_role_permissions TO anon;
GRANT ALL ON TABLE public.staff_role_permissions TO authenticated;
GRANT ALL ON TABLE public.staff_role_permissions TO service_role;


--
-- Name: TABLE staff_roles; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.staff_roles TO anon;
GRANT ALL ON TABLE public.staff_roles TO authenticated;
GRANT ALL ON TABLE public.staff_roles TO service_role;


--
-- Name: TABLE stock_movements; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE public.stock_movements TO anon;
GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE public.stock_movements TO authenticated;
GRANT ALL ON TABLE public.stock_movements TO service_role;


--
-- Name: TABLE stock_balances; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.stock_balances TO anon;
GRANT ALL ON TABLE public.stock_balances TO authenticated;
GRANT ALL ON TABLE public.stock_balances TO service_role;


--
-- Name: TABLE stock_lots; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.stock_lots TO anon;
GRANT ALL ON TABLE public.stock_lots TO authenticated;
GRANT ALL ON TABLE public.stock_lots TO service_role;


--
-- Name: SEQUENCE stock_movements_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.stock_movements_id_seq TO anon;
GRANT ALL ON SEQUENCE public.stock_movements_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.stock_movements_id_seq TO service_role;


--
-- Name: TABLE storage_areas; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.storage_areas TO anon;
GRANT ALL ON TABLE public.storage_areas TO authenticated;
GRANT ALL ON TABLE public.storage_areas TO service_role;


--
-- Name: TABLE vendor_contacts; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.vendor_contacts TO anon;
GRANT ALL ON TABLE public.vendor_contacts TO authenticated;
GRANT ALL ON TABLE public.vendor_contacts TO service_role;


--
-- Name: TABLE vendor_credential_events; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.vendor_credential_events TO anon;
GRANT ALL ON TABLE public.vendor_credential_events TO authenticated;
GRANT ALL ON TABLE public.vendor_credential_events TO service_role;


--
-- Name: SEQUENCE vendor_credential_events_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.vendor_credential_events_id_seq TO anon;
GRANT ALL ON SEQUENCE public.vendor_credential_events_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.vendor_credential_events_id_seq TO service_role;


--
-- Name: TABLE vendor_ordering_credentials; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.vendor_ordering_credentials TO anon;
GRANT ALL ON TABLE public.vendor_ordering_credentials TO authenticated;
GRANT ALL ON TABLE public.vendor_ordering_credentials TO service_role;


--
-- Name: TABLE vendor_products; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.vendor_products TO anon;
GRANT ALL ON TABLE public.vendor_products TO authenticated;
GRANT ALL ON TABLE public.vendor_products TO service_role;


--
-- Name: TABLE vendors; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.vendors TO anon;
GRANT ALL ON TABLE public.vendors TO authenticated;
GRANT ALL ON TABLE public.vendors TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR SEQUENCES; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR SEQUENCES; Type: DEFAULT ACL; Schema: public; Owner: -
--



--
-- Name: DEFAULT PRIVILEGES FOR FUNCTIONS; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR FUNCTIONS; Type: DEFAULT ACL; Schema: public; Owner: -
--



--
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: public; Owner: -
--



--
-- PostgreSQL database dump complete
--



-- Storage buckets and file access rules
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('artist-images', 'artist-images', true, 5242880, '{image/jpeg,image/png,image/webp,image/gif,image/avif}'::text[]) on conflict (id) do nothing;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('event-images', 'event-images', true, 5242880, '{image/jpeg,image/png,image/webp,image/gif,image/avif}'::text[]) on conflict (id) do nothing;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('invoices', 'invoices', false, 20971520, '{application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif}'::text[]) on conflict (id) do nothing;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('item-photos', 'item-photos', false, 5242880, '{image/jpeg,image/png,image/webp}'::text[]) on conflict (id) do nothing;
create policy invoices_files_delete on storage.objects as PERMISSIVE for DELETE to authenticated using (((bucket_id = 'invoices'::text) AND public.has_permission('orders.manage'::text) AND (NOT (EXISTS ( SELECT 1
   FROM public.invoices i
  WHERE ((i.file_path = objects.name) AND (i.status = 'approved'::text)))))));
create policy invoices_files_insert on storage.objects as PERMISSIVE for INSERT to authenticated with check (((bucket_id = 'invoices'::text) AND public.has_permission('orders.manage'::text)));
create policy invoices_files_select on storage.objects as PERMISSIVE for SELECT to authenticated using (((bucket_id = 'invoices'::text) AND (public.has_permission('orders.manage'::text) OR public.has_permission('inventory.manage'::text))));
create policy item_photos_delete on storage.objects as PERMISSIVE for DELETE to authenticated using (((bucket_id = 'item-photos'::text) AND public.has_permission('inventory.manage'::text)));
create policy item_photos_insert on storage.objects as PERMISSIVE for INSERT to authenticated with check (((bucket_id = 'item-photos'::text) AND public.has_permission('inventory.manage'::text)));
create policy item_photos_select on storage.objects as PERMISSIVE for SELECT to authenticated using (((bucket_id = 'item-photos'::text) AND public.can_view_inventory()));
create policy item_photos_update on storage.objects as PERMISSIVE for UPDATE to authenticated using (((bucket_id = 'item-photos'::text) AND public.has_permission('inventory.manage'::text)));
