-- Rate-limit log for emailed sign-in codes. Only the server (service role)
-- reads or writes it; signed-in users and the public have no access.
create table public.sign_in_code_requests (
  id bigint generated always as identity primary key,
  kind text not null,
  email text not null,
  ip text,
  created_at timestamptz not null default now(),
  constraint sign_in_code_requests_kind_check check (kind in ('send', 'verify_fail')),
  constraint sign_in_code_requests_email_check check (char_length(email) <= 254),
  constraint sign_in_code_requests_ip_check check (ip is null or char_length(ip) <= 64)
);

create index sign_in_code_requests_email_idx on public.sign_in_code_requests (kind, email, created_at desc);
create index sign_in_code_requests_ip_idx on public.sign_in_code_requests (kind, ip, created_at desc);
create index sign_in_code_requests_created_idx on public.sign_in_code_requests (created_at);

alter table public.sign_in_code_requests enable row level security;

revoke all on public.sign_in_code_requests from anon, authenticated;
grant all on public.sign_in_code_requests to service_role;
