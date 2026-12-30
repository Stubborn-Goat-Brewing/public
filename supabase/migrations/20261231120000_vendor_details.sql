-- Vendor details vs. ordering: vendors get their own website/phone/email and a
-- type (products and/or services). Ordering fields only apply to product
-- vendors, and the ordering link only applies when ordering online.
-- Contacts get a title, an optional company (for third-party reps), and roles.

alter table public.vendors
  add column if not exists website text,
  add column if not exists phone text,
  add column if not exists email text,
  add column if not exists provides_products boolean not null default true,
  add column if not exists provides_services boolean not null default false;

-- Existing links on vendors that don't order online were really the website.
update public.vendors
   set website = coalesce(website, ordering_url), ordering_url = null
 where ordering_url is not null and ordering_method is distinct from 'online';

alter table public.vendors drop constraint if exists vendors_ordering_method_check;
alter table public.vendors add constraint vendors_ordering_method_check
  check (ordering_method = any (array['online', 'email', 'text', 'phone']));

alter table public.vendors drop constraint if exists vendors_website_check;
alter table public.vendors add constraint vendors_ordering_url_check
  check (ordering_url is null or char_length(ordering_url) <= 300);
alter table public.vendors add constraint vendors_ordering_url_online
  check (ordering_url is null or ordering_method = 'online');
alter table public.vendors add constraint vendors_website_check
  check (website is null or (char_length(website) <= 300 and website ~* '^https?://'));
alter table public.vendors add constraint vendors_phone_check
  check (phone is null or char_length(phone) <= 40);
alter table public.vendors add constraint vendors_email_check
  check (email is null or (char_length(email) <= 254 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'));
alter table public.vendors add constraint vendors_has_type
  check (provides_products or provides_services);

alter table public.vendor_contacts
  add column if not exists title text,
  add column if not exists company text,
  add column if not exists roles text[] not null default '{}';

alter table public.vendor_contacts add constraint vendor_contacts_title_check
  check (title is null or char_length(title) <= 120);
alter table public.vendor_contacts add constraint vendor_contacts_company_check
  check (company is null or char_length(company) <= 120);
alter table public.vendor_contacts add constraint vendor_contacts_roles_check
  check (roles <@ array['ordering', 'sales', 'billing', 'service', 'account_manager', 'other']::text[]);

-- Everyone on file today is who we order through.
update public.vendor_contacts set roles = array['ordering'] where roles = '{}';

create or replace function public.save_vendor_contacts(p_vendor_id uuid, p_contacts jsonb) returns void
    language plpgsql security definer
    set search_path to ''
    as $$
begin
  perform public.assert_permission('inventory.manage');
  if jsonb_typeof(p_contacts) <> 'array' or jsonb_array_length(p_contacts) > 20 then
    raise exception 'Invalid contacts';
  end if;
  delete from public.vendor_contacts where vendor_id = p_vendor_id;
  insert into public.vendor_contacts (vendor_id, name, title, company, phone, email, roles, sort_order)
  select p_vendor_id,
         trim(e.value ->> 'name'),
         nullif(trim(e.value ->> 'title'), ''),
         nullif(trim(e.value ->> 'company'), ''),
         nullif(trim(e.value ->> 'phone'), ''),
         nullif(trim(e.value ->> 'email'), ''),
         coalesce(
           (select array_agg(distinct r) from jsonb_array_elements_text(
              case when jsonb_typeof(e.value -> 'roles') = 'array' then e.value -> 'roles' else '[]'::jsonb end) as r),
           '{}'),
         (e.ord - 1)::int
  from jsonb_array_elements(p_contacts) with ordinality as e(value, ord);
end $$;
