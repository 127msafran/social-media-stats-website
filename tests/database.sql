-- Run after the migration in a disposable Postgres database.
begin;
set local role service_role;
do $$
declare
  first_account uuid;
  second_account uuid;
  resolved uuid;
  conflict_rejected boolean := false;
begin
  first_account := public.complete_connection(null, 'youtube', 'channel-1', 'Channel One', 'ciphertext', repeat('1', 64));
  resolved := public.complete_connection(null, 'youtube', 'channel-1', 'Channel One', 'new-ciphertext', repeat('2', 64));
  if resolved is distinct from first_account then
    raise exception 'Returning creator received a different account';
  end if;
  resolved := public.complete_connection(first_account, 'tiktok', 'creator-1', 'Creator One', 'ciphertext', repeat('3', 64));
  if resolved is distinct from first_account then
    raise exception 'Linked platform created a new account';
  end if;
  second_account := public.complete_connection(null, 'instagram', 'creator-2', 'Creator Two', 'ciphertext', repeat('4', 64));
  begin
    perform public.complete_connection(second_account, 'youtube', 'channel-1', 'Channel One', 'ciphertext', repeat('5', 64));
  exception when others then
    conflict_rejected := true;
  end;
  if not conflict_rejected or exists(select 1 from public.sessions where token_hash = repeat('5', 64)) then
    raise exception 'A conflicting connection or its session was accepted';
  end if;
  if has_table_privilege('anon', 'public.connections', 'SELECT')
     or has_table_privilege('authenticated', 'public.sessions', 'SELECT')
     or has_function_privilege('anon', 'public.complete_connection(uuid,text,text,text,text,text)', 'EXECUTE') then
    raise exception 'Browser roles have access to private credentials or login';
  end if;
end
$$;
rollback;
