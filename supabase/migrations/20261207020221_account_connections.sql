begin;

create table public.accounts (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now()
);

create table public.connections (
  account_id uuid not null references public.accounts(id) on delete cascade,
  provider text not null check (provider in ('youtube', 'tiktok', 'instagram')),
  subject text not null check (length(btrim(subject)) > 0),
  display_name text not null,
  credentials text not null check (length(credentials) > 0),
  refresh_lease_until timestamptz,
  primary key (account_id, provider),
  unique (provider, subject)
);

create table public.sessions (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  account_id uuid not null references public.accounts(id) on delete cascade,
  expires_at timestamptz not null default (now() + interval '30 days')
);
create index sessions_account_expiry_idx on public.sessions (account_id, expires_at);

alter table public.accounts enable row level security;
alter table public.connections enable row level security;
alter table public.sessions enable row level security;

revoke all on public.accounts, public.connections, public.sessions
  from public, anon, authenticated, service_role;
grant select, insert on public.accounts to service_role;
grant select, insert, update on public.connections to service_role;
grant select, insert, delete on public.sessions to service_role;

-- The calling server has already verified the provider identity. Account, link
-- and session creation commit together, including when the first login retries.
create function public.complete_connection(
  p_account_id uuid,
  p_provider text,
  p_subject text,
  p_display_name text,
  p_credentials text,
  p_session_hash text
) returns uuid
language plpgsql security invoker set search_path = ''
as $$
declare
  owner_id uuid;
begin
  -- Two simultaneous first logins for the same subject must see the same owner.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_provider || ':' || p_subject, 0)
  );
  select account_id into owner_id from public.connections
    where provider = p_provider and subject = p_subject;

  if owner_id is not null and p_account_id is not null and owner_id <> p_account_id then
    raise exception 'Platform identity already belongs to another account' using errcode = '23505';
  end if;
  owner_id := coalesce(owner_id, p_account_id);
  if owner_id is null then
    insert into public.accounts default values returning id into owner_id;
  end if;

  insert into public.connections as existing
    (account_id, provider, subject, display_name, credentials)
  values (owner_id, p_provider, p_subject, p_display_name, p_credentials)
  on conflict (account_id, provider) do update
    set display_name = excluded.display_name,
        credentials = excluded.credentials,
        refresh_lease_until = null
    where existing.subject = excluded.subject;
  if not found then
    raise exception 'A different identity for this platform is already linked' using errcode = '23505';
  end if;

  delete from public.sessions where account_id = owner_id and expires_at <= now();
  insert into public.sessions (token_hash, account_id) values (p_session_hash, owner_id);
  return owner_id;
end;
$$;

revoke all on function public.complete_connection(uuid, text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.complete_connection(uuid, text, text, text, text, text)
  to service_role;

commit;
