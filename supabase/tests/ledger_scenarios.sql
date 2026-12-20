-- Ledger scenario tests (plan: Verification).
-- One DO block that acts as an active full-access admin, builds its own fixtures
-- (a throwaway location, areas, vendor, items), runs each scenario in its own
-- savepoint, and ALWAYS ends by raising. The raise rolls back every change,
-- so nothing persists even when the runner auto-commits.
-- Read the result from the final error message: "LEDGER SCENARIOS PASS ..." or "... FAIL ...".
do $ledger$
declare
  v_loc constant smallint := 32001;
  v_admin uuid; v_email text;
  v_vendor uuid; a_x uuid; a_y uuid;
  p_a uuid; p_b uuid; p_c uuid; p_r uuid; p_d uuid; p_q uuid;
  v_count uuid; v_line record; v_group uuid; v_n int; v_q numeric; v_err text;
  v_need0 numeric; v_need1 numeric; v_out numeric; v_qneed0 numeric; v_qusable numeric;
  v_po1 uuid; v_po2 uuid; v_po3 uuid; v_po4 uuid;
  i1 uuid; i2 uuid; i3 uuid; i4 uuid; i5 uuid; i6 uuid; i7 uuid;
  v_stock text; v_txt text; v_flag record;
  v_summary text; v_failed int;
begin
  create temp table _ledger_results (name text, ok boolean, detail text) on commit drop;
  create function pg_temp.expect(p_name text, p_ok boolean, p_detail text default null) returns void
    language sql as $f$ insert into _ledger_results values (p_name, coalesce(p_ok, false), p_detail) $f$;
  create function pg_temp.bal(p_product uuid, p_loc smallint, p_area uuid, p_cond text default 'usable') returns numeric
    language sql as $f$ select public._site_balance(p_product, p_loc, p_area, p_cond) $f$;
  create function pg_temp.po_line(p_po uuid, p_product uuid) returns uuid
    language sql as $f$ select id from public.purchase_order_lines where purchase_order_id = p_po and product_id = p_product $f$;
  -- Draft an order through the suggestions RPC, then place it.
  create function pg_temp.place_po(p_vendor uuid, p_loc smallint, p_product uuid, p_units numeric) returns uuid
    language plpgsql as $f$
    declare v_po uuid;
    begin
      select (x->>'id')::uuid into v_po
        from jsonb_array_elements(public.create_orders_from_suggestions(p_loc, jsonb_build_array(
               jsonb_build_object('vendor_id', p_vendor, 'product_id', p_product, 'units', p_units)))) x limit 1;
      perform public.place_order(v_po);
      return v_po;
    end $f$;
  create function pg_temp.receive(p_po uuid, p_product uuid, p_qty numeric, p_cost numeric) returns uuid
    language sql as $f$
      select public.record_receipt(p_po, 'scn-' || gen_random_uuid()::text, jsonb_build_array(jsonb_build_object(
        'line_id', pg_temp.po_line(p_po, p_product), 'qty_base', p_qty, 'unit_cost', p_cost))) $f$;
  -- Create an invoice with product lines billed per each, then refresh its flags.
  -- Custom-unit ('unit') lines are covered separately in scenario 11b.
  -- p_lines: [{product_id, po_line_id, qty, price}]
  create function pg_temp.invoice(p_vendor uuid, p_no text, p_date date, p_total numeric, p_pos uuid[], p_lines jsonb) returns uuid
    language plpgsql as $f$
    declare v uuid;
    begin
      v := public.create_invoice(p_vendor, p_no, p_date, null, p_total, p_pos, 'Scenario');
      insert into public.invoice_lines (invoice_id, line_no, line_type, description, quantity, unit, unit_name, unit_factor,
             unit_price, extended_price, product_id, purchase_order_line_id, match_source)
      select v, t.ord::int, 'product', 'Scenario line ' || t.ord, (t.l->>'qty')::numeric, 'each', 'each', 1,
             (t.l->>'price')::numeric, round((t.l->>'qty')::numeric * (t.l->>'price')::numeric, 2),
             nullif(t.l->>'product_id', '')::uuid, nullif(t.l->>'po_line_id', '')::uuid, 'manual'
        from jsonb_array_elements(p_lines) with ordinality as t(l, ord);
      perform public._refresh_invoice_flags(v);
      return v;
    end $f$;
  create function pg_temp.open_flags(p_invoice uuid) returns text
    language sql as $f$ select coalesce(string_agg(kind, ',' order by kind), '') from public.invoice_flags
                         where invoice_id = p_invoice and status = 'open' $f$;
  create function pg_temp.stock_snapshot(p_loc smallint) returns text
    language sql as $f$ select coalesce(string_agg(k, ';' order by k), '') from (
      select product_id || ':' || coalesce(area_id::text, '-') || ':' || condition || '=' || sum(qty_base) || '/' || count(*) k
        from public.stock_movements where location_id = p_loc group by product_id, area_id, condition) s $f$;

  -- Act as an active admin with a grants_all role.
  select a.user_id, a.email into v_admin, v_email
    from public.admin_users a join public.admin_user_roles ur on ur.user_id = a.user_id
    join public.staff_roles r on r.key = ur.role_key
   where a.is_active and r.grants_all limit 1;
  if v_admin is null then raise exception 'LEDGER SCENARIOS FAIL: no active full-access admin to act as'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'email', v_email, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_admin::text, true);

  -- Fixtures
  insert into public.locations (id, name, slug, is_active) values (v_loc, 'Scenario Test Site', 'scenario-test-site', true);
  insert into public.storage_areas (location_id, name) values (v_loc, 'Scenario Bar') returning id into a_x;
  insert into public.storage_areas (location_id, name) values (v_loc, 'Scenario Walk-in') returning id into a_y;
  -- Vendor codes are exactly 2 chars and unique, so take the first free one.
  insert into public.vendors (name, code)
  select 'Scenario Supplier', c from (
    select chr(a) || chr(b) c from generate_series(90, 65, -1) a, generate_series(57, 48, -1) b) codes
   where not exists (select 1 from public.vendors v where v.code = codes.c) limit 1
  returning id into v_vendor;

  insert into public.bar_products (sku, brand, name, container_size, units_per_case, vendor, category, vendor_id)
  values ('ZZ-SCN-A', 'Scenario', 'Two-area lager', '12 oz', 24, 'Scenario Supplier', 'Beer', v_vendor) returning id into p_a;
  insert into public.bar_products (sku, brand, name, container_size, units_per_case, vendor, category, vendor_id)
  values ('ZZ-SCN-B', 'Scenario', 'Skipped-line cider', '12 oz', 24, 'Scenario Supplier', 'Beer', v_vendor) returning id into p_b;
  insert into public.bar_products (sku, brand, name, container_size, units_per_case, vendor, category, vendor_id)
  values ('ZZ-SCN-C', 'Scenario', 'Uncounted tonic', '10 oz', 24, 'Scenario Supplier', 'Mixer', v_vendor) returning id into p_c;
  insert into public.bar_products (sku, brand, name, container_size, units_per_case, vendor, category, vendor_id, item_kind)
  values ('ZZ-SCN-R', 'Scenario', 'Pint glass', '16 oz', 24, 'Scenario Supplier', 'Other', v_vendor, 'reusable') returning id into p_r;

  insert into public.bar_products (sku, brand, name, container_size, units_per_case, vendor, category, vendor_id)
  values ('ZZ-SCN-D', 'Scenario', 'Reorder seltzer', '12 oz', 24, 'Scenario Supplier', 'Beer', v_vendor) returning id into p_d;
  insert into public.bar_products (sku, brand, name, container_size, units_per_case, vendor, category, vendor_id)
  values ('ZZ-SCN-Q', 'Scenario', 'Quarantine ale', '12 oz', 24, 'Scenario Supplier', 'Beer', v_vendor) returning id into p_q;

  insert into public.bar_product_locations (product_id, location_id, is_stocked, par_level)
  select p, v_loc, true, 10 from unnest(array[p_a, p_b, p_c, p_r, p_d, p_q]) p;
  insert into public.item_storage_areas (product_id, area_id)
  values (p_a, a_x), (p_a, a_y), (p_b, a_x), (p_b, a_y), (p_c, a_x), (p_r, a_x), (p_d, a_x), (p_q, a_x);

  -- Opening stock through the real correction RPC.
  perform public.record_stock_movement(p_a, v_loc, a_x, 'correction', 10, 'Scenario opening');
  perform public.record_stock_movement(p_a, v_loc, a_y, 'correction', 5, 'Scenario opening');
  perform public.record_stock_movement(p_b, v_loc, a_x, 'correction', 4, 'Scenario opening');
  perform public.record_stock_movement(p_b, v_loc, a_y, 'correction', 6, 'Scenario opening');
  perform public.record_stock_movement(p_c, v_loc, a_x, 'correction', 9, 'Scenario opening');
  perform public.record_stock_movement(p_r, v_loc, a_x, 'correction', 5, 'Scenario opening');
  perform public.record_stock_movement(p_d, v_loc, a_x, 'correction', 2, 'Scenario opening');
  perform public.record_stock_movement(p_q, v_loc, a_x, 'correction', 2, 'Scenario opening');

  -- 1 + 2. One item counted in 2 areas; a skipped line leaves its balance unchanged.
  begin
    v_count := public.start_count_v2(v_loc);
    select count(*) into v_n from public.inventory_count_lines where count_id = v_count and product_id = p_a;
    perform pg_temp.expect('count: item has a line per area', v_n = 2, v_n || ' lines');

    for v_line in select id, area_id, version, product_id from public.inventory_count_lines
                   where count_id = v_count and product_id in (p_a, p_b) loop
      if v_line.product_id = p_a then
        perform public.save_count_line_v2(v_line.id, case when v_line.area_id = a_x then 8 else 7 end, null, v_line.version);
      elsif v_line.area_id = a_x then
        perform public.save_count_line_v2(v_line.id, 3, null, v_line.version);  -- B's walk-in line stays skipped
      end if;
    end loop;
    perform public.finalize_count(v_count, 'Scenario count');

    perform pg_temp.expect('count: 2 areas set to counted qty',
      pg_temp.bal(p_a, v_loc, a_x) = 8 and pg_temp.bal(p_a, v_loc, a_y) = 7,
      'bar=' || pg_temp.bal(p_a, v_loc, a_x) || ' walk-in=' || pg_temp.bal(p_a, v_loc, a_y));
    perform pg_temp.expect('count: skipped line balance unchanged', pg_temp.bal(p_b, v_loc, a_y) = 6,
      'walk-in=' || pg_temp.bal(p_b, v_loc, a_y));
    perform pg_temp.expect('count: counted sibling line still adjusted', pg_temp.bal(p_b, v_loc, a_x) = 3,
      'bar=' || pg_temp.bal(p_b, v_loc, a_x));
    perform pg_temp.expect('count: uncounted item unchanged', pg_temp.bal(p_c, v_loc, null) = 9,
      'site=' || pg_temp.bal(p_c, v_loc, null));
  exception when others then
    perform pg_temp.expect('count scenarios', false, 'raised: ' || sqlerrm);
  end;

  -- 3. Transfers preserve the site total.
  begin
    v_q := pg_temp.bal(p_a, v_loc, null);
    v_group := public.record_stock_transfer(p_a, v_loc, a_x, v_loc, a_y, 3);
    perform pg_temp.expect('transfer: site total preserved', pg_temp.bal(p_a, v_loc, null) = v_q,
      'before=' || v_q || ' after=' || pg_temp.bal(p_a, v_loc, null));
    perform pg_temp.expect('transfer: areas moved',
      pg_temp.bal(p_a, v_loc, a_x) = 5 and pg_temp.bal(p_a, v_loc, a_y) = 10,
      'bar=' || pg_temp.bal(p_a, v_loc, a_x) || ' walk-in=' || pg_temp.bal(p_a, v_loc, a_y));
    select count(*), sum(qty_base) into v_n, v_q from public.stock_movements where group_id = v_group;
    perform pg_temp.expect('transfer: paired out/in rows net to zero', v_n = 2 and v_q = 0, v_n || ' rows, net ' || v_q);
  exception when others then
    perform pg_temp.expect('transfer scenario', false, 'raised: ' || sqlerrm);
  end;

  -- 5. Waste and breakage are traceable.
  begin
    v_group := public.record_stock_movement(p_a, v_loc, a_y, 'breakage', 1, 'Dropped case');
    select count(*) into v_n from public.stock_movements
     where group_id = v_group and movement_type = 'breakage' and qty_base = -1
       and reason = 'Dropped case' and user_id = v_admin and user_email = v_email and area_id = a_y;
    perform pg_temp.expect('loss: breakage row has type, reason, who, where', v_n = 1, v_n || ' matching rows');
    v_group := public.record_stock_movement(p_c, v_loc, a_x, 'waste', 2, 'Flat');
    select count(*) into v_n from public.stock_movements
     where group_id = v_group and movement_type = 'waste' and qty_base = -2 and reason = 'Flat' and user_email = v_email;
    perform pg_temp.expect('loss: waste row traceable', v_n = 1, v_n || ' matching rows');
    begin
      perform public.record_stock_movement(p_c, v_loc, a_x, 'waste', 1);
      perform pg_temp.expect('loss: waste without a reason is rejected', false, 'accepted');
    exception when others then
      perform pg_temp.expect('loss: waste without a reason is rejected', sqlerrm like 'Enter a reason%', sqlerrm);
    end;
  exception when others then
    perform pg_temp.expect('loss scenarios', false, 'raised: ' || sqlerrm);
  end;

  -- 8. Reusable items reject consumption.
  begin
    begin
      perform public.record_stock_movement(p_r, v_loc, a_x, 'consumption', 1, 'Used');
      perform pg_temp.expect('reusable: consumption rejected', false, 'accepted');
    exception when others then
      perform pg_temp.expect('reusable: consumption rejected', sqlerrm like 'Reusable items are not consumed%', sqlerrm);
    end;
    perform public.record_stock_movement(p_r, v_loc, a_x, 'breakage', 1, 'Chipped');
    perform pg_temp.expect('reusable: breakage still allowed', pg_temp.bal(p_r, v_loc, null) = 4,
      'site=' || pg_temp.bal(p_r, v_loc, null));
  exception when others then
    perform pg_temp.expect('reusable scenarios', false, 'raised: ' || sqlerrm);
  end;

  -- 4, 6, 7. Incoming orders reduce suggestions; a partial receipt updates stock and outstanding;
  -- quarantined stock is excluded from suggestions.
  begin
    select need_base into v_need0 from public.order_suggestions(v_loc) where product_id = p_d;
    select need_base, usable_base into v_qneed0, v_qusable from public.order_suggestions(v_loc) where product_id = p_q;
    v_po1 := pg_temp.place_po(v_vendor, v_loc, p_d, 3);
    select need_base, outstanding_base into v_need1, v_out from public.order_suggestions(v_loc) where product_id = p_d;
    perform pg_temp.expect('suggest: incoming order reduces need',
      v_need1 = greatest(v_need0 - 3, 0) and v_out = 3,
      'need ' || v_need0 || ' -> ' || v_need1 || ', outstanding ' || v_out);

    perform public.record_receipt(v_po1, 'scn-' || gen_random_uuid()::text, jsonb_build_array(
      jsonb_build_object('line_id', pg_temp.po_line(v_po1, p_d), 'qty_base', 2, 'unit_cost', 1),
      jsonb_build_object('product_id', p_q, 'qty_base', 5, 'condition', 'quarantined')));
    select outstanding_base into v_out from public.po_line_status where line_id = pg_temp.po_line(v_po1, p_d);
    perform pg_temp.expect('receipt: partial receipt adds stock', pg_temp.bal(p_d, v_loc, null) = 4,
      'site=' || pg_temp.bal(p_d, v_loc, null));
    perform pg_temp.expect('receipt: outstanding drops to the remainder', v_out = 1, 'outstanding=' || v_out);
    select status into v_txt from public.purchase_orders where id = v_po1;
    perform pg_temp.expect('receipt: partially received order stays open for receiving', v_txt = 'ordered', v_txt);
    select need_base into v_q from public.order_suggestions(v_loc) where product_id = p_d;
    perform pg_temp.expect('receipt: need unchanged (stock up, outstanding down)', v_q = v_need1, v_need1 || ' -> ' || v_q);

    select need_base, usable_base into v_need1, v_q from public.order_suggestions(v_loc) where product_id = p_q;
    perform pg_temp.expect('quarantine: stock recorded as quarantined', pg_temp.bal(p_q, v_loc, null, 'quarantined') = 5,
      'quarantined=' || pg_temp.bal(p_q, v_loc, null, 'quarantined'));
    perform pg_temp.expect('quarantine: excluded from suggestions', v_q = v_qusable and v_need1 = v_qneed0,
      'usable ' || v_qusable || ' -> ' || v_q || ', need ' || v_qneed0 || ' -> ' || v_need1);
  exception when others then
    perform pg_temp.expect('ordering scenarios', false, 'raised: ' || sqlerrm);
  end;

  -- Orders the invoice scenarios bill against, each fully received at $1 per base unit.
  begin
    v_po2 := pg_temp.place_po(v_vendor, v_loc, p_a, 4); perform pg_temp.receive(v_po2, p_a, 4, 1);
    v_po3 := pg_temp.place_po(v_vendor, v_loc, p_b, 6); perform pg_temp.receive(v_po3, p_b, 6, 1);
    v_po4 := pg_temp.place_po(v_vendor, v_loc, p_c, 10); perform pg_temp.receive(v_po4, p_c, 10, 1);
  exception when others then
    perform pg_temp.expect('invoice fixtures', false, 'raised: ' || sqlerrm);
  end;

  -- 9 + 10a. One invoice across 2 POs matches cleanly; creating, linking, and approving leaves stock unchanged.
  begin
    v_stock := pg_temp.stock_snapshot(v_loc);
    i1 := pg_temp.invoice(v_vendor, 'SCN-1001', current_date - 5, 10, array[v_po2, v_po3], jsonb_build_array(
      jsonb_build_object('product_id', p_a, 'po_line_id', pg_temp.po_line(v_po2, p_a), 'qty', 4, 'price', 1),
      jsonb_build_object('product_id', p_b, 'po_line_id', pg_temp.po_line(v_po3, p_b), 'qty', 6, 'price', 1)));
    v_txt := pg_temp.open_flags(i1);
    perform pg_temp.expect('match: 1 invoice across 2 POs has no flags', v_txt = '', v_txt);
    select count(distinct purchase_order_id), bool_and(invoiced_base_this = received_base) into v_n, v_err
      from public.invoice_match where invoice_id = i1;
    perform pg_temp.expect('match: both POs billed in full', v_n = 2 and v_err = 'true', v_n || ' POs, all billed=' || v_err);
    perform public.approve_invoice_v2(i1);
    select status into v_txt from public.invoices where id = i1;
    perform pg_temp.expect('invoice: approved', v_txt = 'approved', v_txt);
    perform pg_temp.expect('invoice: create/link/approve leaves stock unchanged', pg_temp.stock_snapshot(v_loc) = v_stock);
  exception when others then
    perform pg_temp.expect('single-invoice scenarios', false, 'raised: ' || sqlerrm);
  end;

  -- 10b. Two invoices on one PO.
  begin
    i2 := pg_temp.invoice(v_vendor, 'SCN-1002', current_date - 4, 6, array[v_po4], jsonb_build_array(
      jsonb_build_object('product_id', p_c, 'po_line_id', pg_temp.po_line(v_po4, p_c), 'qty', 6, 'price', 1)));
    i3 := pg_temp.invoice(v_vendor, 'SCN-1003', current_date - 3, 4, array[v_po4], jsonb_build_array(
      jsonb_build_object('product_id', p_c, 'po_line_id', pg_temp.po_line(v_po4, p_c), 'qty', 4, 'price', 1)));
    perform public._refresh_invoice_flags(i2);
    perform pg_temp.expect('match: 2 invoices on 1 PO have no flags',
      pg_temp.open_flags(i2) = '' and pg_temp.open_flags(i3) = '',
      'first=[' || pg_temp.open_flags(i2) || '] second=[' || pg_temp.open_flags(i3) || ']');
    select invoiced_base, invoiced_base_this into v_q, v_out from public.invoice_match
     where invoice_id = i3 and po_line_id = pg_temp.po_line(v_po4, p_c);
    perform pg_temp.expect('match: PO line totals both invoices', v_q = 10 and v_out = 4,
      'invoiced=' || v_q || ' this=' || v_out);
  exception when others then
    perform pg_temp.expect('two-invoice scenario', false, 'raised: ' || sqlerrm);
  end;

  -- 11. Over-billing, a price variance, and an unmatched line each flag; approval waits for resolution.
  begin
    i4 := pg_temp.invoice(v_vendor, 'SCN-1004', current_date - 2, 5, array[v_po2], jsonb_build_array(
      jsonb_build_object('product_id', p_a, 'po_line_id', pg_temp.po_line(v_po2, p_a), 'qty', 2, 'price', 1.5),
      jsonb_build_object('product_id', p_b, 'qty', 2, 'price', 1)));
    update public.invoices set match_tolerance_pct = 1, match_tolerance_abs = 0.01 where id = i4;
    perform public._refresh_invoice_flags(i4);
    v_txt := pg_temp.open_flags(i4);
    perform pg_temp.expect('flags: over-billing flagged', v_txt like '%over_billed%', v_txt);
    perform pg_temp.expect('flags: price variance flagged', v_txt like '%price_variance%', v_txt);
    perform pg_temp.expect('flags: unmatched line flagged', v_txt like '%unmatched_line%', v_txt);
    begin
      perform public.approve_invoice_v2(i4);
      perform pg_temp.expect('flags: approval blocked while open', false, 'approved');
    exception when others then
      perform pg_temp.expect('flags: approval blocked while open', sqlerrm like '%open flag(s)%', sqlerrm);
    end;
    for v_flag in select id from public.invoice_flags where invoice_id = i4 and status = 'open' loop
      perform public.resolve_invoice_flag(v_flag.id, 'Scenario resolution');
    end loop;
    perform public.approve_invoice_v2(i4);
    select status into v_txt from public.invoices where id = i4;
    perform pg_temp.expect('flags: approval allowed once resolved', v_txt = 'approved', v_txt);
  exception when others then
    perform pg_temp.expect('flag scenarios', false, 'raised: ' || sqlerrm);
  end;

  -- 11b. A line priced in a custom unit approves and is recorded in eaches at the same line value.
  begin
    i7 := pg_temp.invoice(v_vendor, 'SCN-1007', current_date - 2, 18, '{}', '[]');
    insert into public.invoice_lines (invoice_id, line_no, line_type, description, quantity, unit, unit_name, unit_factor,
           unit_price, extended_price, product_id, match_source)
    values (i7, 1, 'product', 'Scenario six-pack', 2, 'unit', 'six-pack', 6, 9, 18, p_a, 'manual');
    perform public._refresh_invoice_flags(i7);
    for v_flag in select id from public.invoice_flags where invoice_id = i7 and status = 'open' loop
      perform public.resolve_invoice_flag(v_flag.id, 'Scenario resolution');
    end loop;
    perform public.approve_invoice_v2(i7);
    select status into v_txt from public.invoices where id = i7;
    perform pg_temp.expect('custom unit: invoice approves', v_txt = 'approved', v_txt);
    select ph.unit, round(ph.quantity * ph.unit_price, 2), round(ph.quantity * ph.cost_per_each, 2) into v_txt, v_q, v_out
      from public.product_price_history ph where ph.invoice_id = i7;
    perform pg_temp.expect('custom unit: recorded in eaches at the same value',
      v_txt = 'each' and v_q = 18 and v_out = 18, v_txt || ' value=' || v_q || ' cost=' || v_out);
    begin
      update public.invoices set status = 'needs_review', approved_at = null where id = i7;
      delete from public.product_price_history where invoice_id = i7;
      update public.invoice_lines set unit_factor = null where invoice_id = i7;
      perform public.approve_invoice(i7);
      perform pg_temp.expect('custom unit: size required', false, 'approved');
    exception when others then
      -- The table constraint normally stops this first; approve_invoice's own check is a backstop.
      perform pg_temp.expect('custom unit: size required',
        sqlerrm like '%invoice_lines_v2_check%' or sqlerrm like '%custom unit needs its size%', sqlerrm);
    end;
  exception when others then
    perform pg_temp.expect('custom unit scenario', false, 'raised: ' || sqlerrm);
  end;

  -- 12 + 13. A re-entered number is a possible duplicate; an invoice without a PO is flagged no_po.
  begin
    i5 := pg_temp.invoice(v_vendor, 'INV-0042', current_date - 1, 7, '{}', '[]');
    perform pg_temp.expect('no_po: invoice without a PO flagged', pg_temp.open_flags(i5) like '%no_po%', pg_temp.open_flags(i5));
    i6 := pg_temp.invoice(v_vendor, 'inv 42', current_date, 8, '{}', '[]');
    select count(*) into v_n from public.invoice_flags
     where invoice_id = i6 and kind = 'possible_duplicate' and other_invoice_id = i5 and status = 'open';
    perform pg_temp.expect('duplicate: "INV-0042" vs "inv 42" flagged', v_n = 1, pg_temp.open_flags(i6));
    begin
      perform public.approve_invoice_v2(i6);
      perform pg_temp.expect('duplicate: approval blocked', false, 'approved');
    exception when others then
      perform pg_temp.expect('duplicate: approval blocked', sqlerrm like 'Confirm this isn''t a duplicate%', sqlerrm);
    end;
  exception when others then
    perform pg_temp.expect('duplicate/no_po scenarios', false, 'raised: ' || sqlerrm);
  end;

  -- 14. Payments change payment status only, not review or fulfillment status.
  begin
    select string_agg(po.id || '=' || po.status, ',' order by po.id) into v_stock
      from public.purchase_orders po where po.id in (v_po2, v_po3);
    select string_agg(s.line_id || '=' || s.status || '/' || s.outstanding_base, ',' order by s.line_id) into v_err
      from public.po_line_status s where s.purchase_order_id in (v_po2, v_po3);
    perform public.record_invoice_payment(i1, 4, current_date, 'check', 'SCN-PAY-1');
    select payment_status || '/' || status into v_txt from public.invoices where id = i1;
    perform pg_temp.expect('payment: partial payment keeps approval', v_txt = 'partially_paid/approved', v_txt);
    perform public.record_invoice_payment(i1, 6, current_date, 'ach', 'SCN-PAY-2');
    select payment_status || '/' || status into v_txt from public.invoices where id = i1;
    perform pg_temp.expect('payment: full payment keeps approval', v_txt = 'paid/approved', v_txt);
    perform public.record_invoice_payment(i6, 3, current_date, 'card', 'SCN-PAY-3');
    select payment_status || '/' || status into v_txt from public.invoices where id = i6;
    perform pg_temp.expect('payment: paying an unreviewed invoice keeps it in review', v_txt = 'partially_paid/needs_review', v_txt);
    perform pg_temp.expect('payment: order fulfillment unchanged',
      (select string_agg(po.id || '=' || po.status, ',' order by po.id) from public.purchase_orders po where po.id in (v_po2, v_po3)) = v_stock
      and (select string_agg(s.line_id || '=' || s.status || '/' || s.outstanding_base, ',' order by s.line_id)
             from public.po_line_status s where s.purchase_order_id in (v_po2, v_po3)) = v_err);
  exception when others then
    perform pg_temp.expect('payment scenarios', false, 'raised: ' || sqlerrm);
  end;

  -- Summary. Always raise so the whole run rolls back.
  select count(*) filter (where not ok),
         string_agg(case when ok then 'PASS ' else 'FAIL ' end || name || coalesce(' (' || detail || ')', ''), E'\n')
    into v_failed, v_summary from _ledger_results;
  raise exception '%', format(E'LEDGER SCENARIOS %s: %s checks, %s failed (rolled back)\n%s',
    case when v_failed = 0 then 'PASS' else 'FAIL' end,
    (select count(*) from _ledger_results), v_failed, v_summary);
end
$ledger$;
