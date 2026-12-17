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
  p_a uuid; p_b uuid; p_c uuid; p_r uuid;
  v_count uuid; v_line record; v_group uuid; v_n int; v_q numeric; v_err text;
  v_summary text; v_failed int;
begin
  create temp table _ledger_results (name text, ok boolean, detail text) on commit drop;
  create function pg_temp.expect(p_name text, p_ok boolean, p_detail text default null) returns void
    language sql as $f$ insert into _ledger_results values (p_name, coalesce(p_ok, false), p_detail) $f$;
  create function pg_temp.bal(p_product uuid, p_loc smallint, p_area uuid, p_cond text default 'usable') returns numeric
    language sql as $f$ select public._site_balance(p_product, p_loc, p_area, p_cond) $f$;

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

  insert into public.bar_product_locations (product_id, location_id, is_stocked, par_level)
  select p, v_loc, true, 10 from unnest(array[p_a, p_b, p_c, p_r]) p;
  insert into public.item_storage_areas (product_id, area_id)
  values (p_a, a_x), (p_a, a_y), (p_b, a_x), (p_b, a_y), (p_c, a_x), (p_r, a_x);

  -- Opening stock through the real correction RPC.
  perform public.record_stock_movement(p_a, v_loc, a_x, 'correction', 10, 'Scenario opening');
  perform public.record_stock_movement(p_a, v_loc, a_y, 'correction', 5, 'Scenario opening');
  perform public.record_stock_movement(p_b, v_loc, a_x, 'correction', 4, 'Scenario opening');
  perform public.record_stock_movement(p_b, v_loc, a_y, 'correction', 6, 'Scenario opening');
  perform public.record_stock_movement(p_c, v_loc, a_x, 'correction', 9, 'Scenario opening');
  perform public.record_stock_movement(p_r, v_loc, a_x, 'correction', 5, 'Scenario opening');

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

  -- Summary. Always raise so the whole run rolls back.
  select count(*) filter (where not ok),
         string_agg(case when ok then 'PASS ' else 'FAIL ' end || name || coalesce(' (' || detail || ')', ''), E'\n')
    into v_failed, v_summary from _ledger_results;
  raise exception '%', format(E'LEDGER SCENARIOS %s: %s checks, %s failed (rolled back)\n%s',
    case when v_failed = 0 then 'PASS' else 'FAIL' end,
    (select count(*) from _ledger_results), v_failed, v_summary);
end
$ledger$;
