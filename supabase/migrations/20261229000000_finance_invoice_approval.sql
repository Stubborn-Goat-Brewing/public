-- Separate invoice checking/approval (finance) from ordering.
--   orders.manage    -> upload an invoice to an order and let it be read (statuses uploading/extracting/failed)
--   invoices.approve -> check invoices against orders, resolve flags, dispute, approve, reopen (new)
--   invoices.pay     -> record and schedule payments (unchanged)

insert into public.staff_permissions (key, label, description, sort_order)
values ('invoices.approve', 'Check and approve invoices',
        'Review invoices against orders and deliveries, resolve flags and disputes, and approve them for payment.', 10)
on conflict (key) do update set label = excluded.label, description = excluded.description;

insert into public.staff_roles (key, name, description, grants_all, sort_order, source)
values ('bookkeeper', 'Bookkeeper', 'Check invoices against orders, approve them, and record payments.', false, 6, 'system')
on conflict (key) do nothing;

insert into public.staff_role_permissions (role_key, permission_key)
values ('bookkeeper', 'invoices.approve'), ('bookkeeper', 'invoices.pay')
on conflict do nothing;

-- Move the review/approval functions from orders.manage to invoices.approve, and let either
-- ordering or finance create an invoice. Rewrites the live definitions so nothing else changes.
do $$
declare
  v_fn text;
  v_def text;
  v_new text;
  v_old_check constant text := 'public.assert_permission(''orders.manage'')';
begin
  foreach v_fn in array array[
    'approve_invoice', 'approve_invoice_v2', 'confirm_not_duplicate', 'dispute_invoice', 'end_invoice_dispute',
    'link_invoice_po', 'unlink_invoice_po', 'refresh_invoice_flags', 'reopen_invoice', 'reopen_invoice_flag',
    'resolve_invoice_flag', 'update_invoice_v2_fields', 'create_invoice'
  ] loop
    for v_def in
      select pg_get_functiondef(p.oid) from pg_proc p
      where p.pronamespace = 'public'::regnamespace and p.proname = v_fn
    loop
      if position(v_old_check in v_def) = 0 then
        raise exception 'Function % does not check orders.manage as expected', v_fn;
      end if;
      if v_fn = 'create_invoice' then
        v_new := replace(v_def, 'perform ' || v_old_check || ';',
          'if not (public.has_permission(''orders.manage'') or public.has_permission(''invoices.approve'')) then'
          || ' raise exception ''You do not have permission to do that.'' using errcode = ''42501''; end if;');
        if v_new = v_def then
          raise exception 'create_invoice permission check has an unexpected form';
        end if;
      else
        v_new := replace(v_def, v_old_check, 'public.assert_permission(''invoices.approve'')');
      end if;
      execute v_new;
    end loop;
  end loop;
end
$$;

-- Payment history is finance information.
do $$
declare
  v_def text;
begin
  for v_def in
    select pg_get_functiondef(p.oid) from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname = 'invoice_payment_history'
  loop
    if position('public.has_permission(''orders.manage'')' in v_def) = 0 then
      raise exception 'invoice_payment_history does not check orders.manage as expected';
    end if;
    execute replace(v_def, 'public.has_permission(''orders.manage'')',
      '(public.has_permission(''orders.manage'') or public.has_permission(''invoices.approve'') or public.has_permission(''invoices.pay''))');
  end loop;
end
$$;

-- Finance needs read access to vendors, products, and deliveries to check invoices.
create or replace function public.can_view_inventory() returns boolean
  language sql stable security definer
  set search_path to ''
as $$
  select public.has_permission('inventory.count') or public.has_permission('inventory.manage')
      or public.has_permission('orders.manage') or public.has_permission('invoices.approve')
      or public.has_permission('invoices.pay');
$$;

-- Invoices
drop policy if exists invoices_select on public.invoices;
create policy invoices_select on public.invoices for select to authenticated using (
  public.has_permission('orders.manage') or public.has_permission('inventory.manage')
  or public.has_permission('invoices.approve') or public.has_permission('invoices.pay'));

drop policy if exists invoices_insert on public.invoices;
create policy invoices_insert on public.invoices for insert to authenticated with check (
  (public.has_permission('orders.manage') or public.has_permission('invoices.approve'))
  and status = 'uploading' and approved_at is null);

-- Ordering can only move an invoice through upload and reading; finance edits it until approved.
drop policy if exists invoices_update on public.invoices;
create policy invoices_update on public.invoices for update to authenticated
using (
  (public.has_permission('invoices.approve') and status <> 'approved')
  or (public.has_permission('orders.manage') and status in ('uploading', 'extracting', 'failed')))
with check (
  approved_at is null and (
    (public.has_permission('invoices.approve') and status <> 'approved')
    or (public.has_permission('orders.manage') and status in ('uploading', 'extracting', 'failed', 'needs_review'))));

drop policy if exists invoices_delete on public.invoices;
create policy invoices_delete on public.invoices for delete to authenticated using (
  status <> 'approved' and (public.has_permission('orders.manage') or public.has_permission('invoices.approve')));

-- Invoice lines
drop policy if exists invoice_lines_select on public.invoice_lines;
create policy invoice_lines_select on public.invoice_lines for select to authenticated using (
  public.has_permission('orders.manage') or public.has_permission('inventory.manage')
  or public.has_permission('invoices.approve') or public.has_permission('invoices.pay'));

drop policy if exists invoice_lines_write on public.invoice_lines;
create policy invoice_lines_write on public.invoice_lines to authenticated
using (exists (
  select 1 from public.invoices i where i.id = invoice_lines.invoice_id and (
    (public.has_permission('invoices.approve') and i.status <> 'approved')
    or (public.has_permission('orders.manage') and i.status in ('uploading', 'extracting', 'failed')))))
with check (exists (
  select 1 from public.invoices i where i.id = invoice_lines.invoice_id and (
    (public.has_permission('invoices.approve') and i.status <> 'approved')
    or (public.has_permission('orders.manage') and i.status in ('uploading', 'extracting', 'failed')))));

-- Related invoice records: add finance read access.
drop policy if exists invoice_files_select on public.invoice_files;
create policy invoice_files_select on public.invoice_files for select to authenticated using (
  public.has_permission('orders.manage') or public.has_permission('inventory.manage')
  or public.has_permission('invoices.approve') or public.has_permission('invoices.pay'));

drop policy if exists invoice_flags_select on public.invoice_flags;
create policy invoice_flags_select on public.invoice_flags for select to authenticated using (
  public.has_permission('orders.manage') or public.has_permission('inventory.manage')
  or public.has_permission('invoices.approve') or public.has_permission('invoices.pay'));

drop policy if exists invoice_payments_select on public.invoice_payments;
create policy invoice_payments_select on public.invoice_payments for select to authenticated using (
  public.has_permission('orders.manage') or public.has_permission('inventory.manage')
  or public.has_permission('invoices.approve') or public.has_permission('invoices.pay'));

drop policy if exists invoice_purchase_orders_select on public.invoice_purchase_orders;
create policy invoice_purchase_orders_select on public.invoice_purchase_orders for select to authenticated using (
  public.has_permission('orders.manage') or public.has_permission('inventory.manage')
  or public.has_permission('invoices.approve') or public.has_permission('invoices.pay'));

-- Finance reads the orders an invoice is checked against.
drop policy if exists purchase_orders_finance_select on public.purchase_orders;
create policy purchase_orders_finance_select on public.purchase_orders for select to authenticated using (
  public.has_permission('invoices.approve') or public.has_permission('invoices.pay'));

drop policy if exists purchase_order_lines_finance_select on public.purchase_order_lines;
create policy purchase_order_lines_finance_select on public.purchase_order_lines for select to authenticated using (
  public.has_permission('invoices.approve') or public.has_permission('invoices.pay'));

-- Invoice files in storage
drop policy if exists invoices_files_select on storage.objects;
create policy invoices_files_select on storage.objects for select to authenticated using (
  bucket_id = 'invoices' and (
    public.has_permission('orders.manage') or public.has_permission('inventory.manage')
    or public.has_permission('invoices.approve') or public.has_permission('invoices.pay')));

drop policy if exists invoices_files_insert on storage.objects;
create policy invoices_files_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'invoices' and (public.has_permission('orders.manage') or public.has_permission('invoices.approve')));

drop policy if exists invoices_files_delete on storage.objects;
create policy invoices_files_delete on storage.objects for delete to authenticated using (
  bucket_id = 'invoices'
  and (public.has_permission('orders.manage') or public.has_permission('invoices.approve'))
  and not exists (select 1 from public.invoices i where i.file_path = objects.name and i.status = 'approved'));
