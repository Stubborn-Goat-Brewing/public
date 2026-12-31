-- Optional payment receipts, stored in the private invoices bucket under receipts/<invoice>/<payment>/.

alter table public.invoice_payments
  add column if not exists receipt_path text,
  add column if not exists receipt_name text,
  add column if not exists receipt_size bigint;

alter table public.invoice_payments drop constraint if exists invoice_payments_receipt_check;
alter table public.invoice_payments add constraint invoice_payments_receipt_check check (
  (receipt_path is null and receipt_name is null and receipt_size is null)
  or (
    receipt_path like 'receipts/%'
    and char_length(receipt_path) <= 300
    and char_length(coalesce(receipt_name, '')) between 1 and 200
    and receipt_size between 1 and 20971520
  )
);

-- Attaches (or clears, when p_path is null) a payment's receipt. Returns the replaced file path so the caller can remove it.
create or replace function public.set_invoice_payment_receipt(
  p_payment_id uuid, p_path text, p_name text, p_size bigint
) returns text
  language plpgsql security definer
  set search_path to ''
as $$
declare v_pay public.invoice_payments%rowtype; v_voided timestamptz;
begin
  perform public.assert_permission('invoices.pay');
  select * into v_pay from public.invoice_payments where id = p_payment_id for update;
  if not found then raise exception 'Payment not found.' using errcode = 'P0002'; end if;
  select voided_at into v_voided from public.invoices where id = v_pay.invoice_id;
  if v_voided is not null then raise exception 'This invoice was voided.' using errcode = 'P0001'; end if;

  if p_path is not null then
    if p_path not like 'receipts/' || v_pay.invoice_id || '/' || v_pay.id || '/%' or p_path like '%..%' then
      raise exception 'Invalid receipt file.' using errcode = '22023';
    end if;
    if not exists (select 1 from storage.objects where bucket_id = 'invoices' and name = p_path) then
      raise exception 'The receipt upload did not finish. Try again.' using errcode = '22023';
    end if;
    if char_length(coalesce(trim(p_name), '')) not between 1 and 200 or p_size is null or p_size not between 1 and 20971520 then
      raise exception 'Invalid receipt file.' using errcode = '22023';
    end if;
  end if;

  update public.invoice_payments
     set receipt_path = p_path,
         receipt_name = case when p_path is null then null else trim(p_name) end,
         receipt_size = case when p_path is null then null else p_size end
   where id = p_payment_id;

  return case when v_pay.receipt_path is distinct from p_path then v_pay.receipt_path end;
end $$;

revoke all on function public.set_invoice_payment_receipt(uuid, text, text, bigint) from public, anon;
grant execute on function public.set_invoice_payment_receipt(uuid, text, text, bigint) to authenticated;

-- People who record payments can upload and remove receipts, but only under receipts/.
drop policy if exists invoice_receipts_insert on storage.objects;
create policy invoice_receipts_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'invoices' and name like 'receipts/%' and public.has_permission('invoices.pay'));

drop policy if exists invoice_receipts_delete on storage.objects;
create policy invoice_receipts_delete on storage.objects for delete to authenticated using (
  bucket_id = 'invoices' and name like 'receipts/%' and public.has_permission('invoices.pay'));
