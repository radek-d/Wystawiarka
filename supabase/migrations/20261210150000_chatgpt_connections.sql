-- Połączenia kont ChatGPT (Sign in with ChatGPT, użycie planu) — jedno na użytkownika panelu.
-- Tokeny w Supabase Vault; funkcje z tokenami tylko dla service_role. Użytkownik widzi wyłącznie stan swojego połączenia.
create table public.chatgpt_connections (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  status text not null default 'connected' check (status in ('connected', 'expired', 'error')),
  plan_usage boolean not null default false,   -- przyznano chatgpt.tokens.use.direct
  email text,
  scopes text,
  access_secret_id uuid,   -- vault.secrets
  refresh_secret_id uuid,  -- vault.secrets
  access_expires_at timestamptz,
  last_error text,
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.chatgpt_oauth_states (
  state text primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  code_verifier text not null,
  created_at timestamptz not null default now()
);

alter table public.chatgpt_connections enable row level security;
alter table public.chatgpt_oauth_states enable row level security;
-- chatgpt_oauth_states: brak polityk = tylko service_role.

-- Stan własnego połączenia (bez identyfikatorów sekretów).
create function public.chatgpt_connection_status()
returns table (status text, plan_usage boolean, email text, access_expires_at timestamptz, last_error text, connected_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select c.status, c.plan_usage, c.email, c.access_expires_at, c.last_error, c.connected_at
  from public.chatgpt_connections c where c.user_id = (select auth.uid())
$$;
revoke all on function public.chatgpt_connection_status() from public, anon;
grant execute on function public.chatgpt_connection_status() to authenticated;

create function public.store_chatgpt_tokens(p_user uuid, access_token text, refresh_token text, expires_at timestamptz,
  p_scopes text default null, p_email text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare a uuid; r uuid; c public.chatgpt_connections;
begin
  select * into c from public.chatgpt_connections where user_id = p_user;
  if c.access_secret_id is null then
    a := vault.create_secret(access_token, 'chatgpt_access_' || p_user::text || '_' || gen_random_uuid()::text);
    r := vault.create_secret(refresh_token, 'chatgpt_refresh_' || p_user::text || '_' || gen_random_uuid()::text);
  else
    perform vault.update_secret(c.access_secret_id, access_token);
    perform vault.update_secret(c.refresh_secret_id, refresh_token);
    a := c.access_secret_id; r := c.refresh_secret_id;
  end if;
  insert into public.chatgpt_connections as x (user_id, status, plan_usage, email, scopes, access_secret_id, refresh_secret_id,
    access_expires_at, last_error, updated_at)
  values (p_user, 'connected', coalesce(p_scopes, '') ~ '(^| )chatgpt\.tokens\.use\.direct( |$)', p_email, p_scopes, a, r,
    expires_at, null, now())
  on conflict (user_id) do update set status = 'connected', access_secret_id = a, refresh_secret_id = r,
    access_expires_at = expires_at, scopes = coalesce(p_scopes, x.scopes),
    plan_usage = coalesce(p_scopes, x.scopes, '') ~ '(^| )chatgpt\.tokens\.use\.direct( |$)',
    email = coalesce(p_email, x.email), last_error = null, updated_at = now();
end $$;

create function public.get_chatgpt_tokens(p_user uuid)
returns table (access_token text, refresh_token text, access_expires_at timestamptz, plan_usage boolean)
language sql stable security definer set search_path = '' as $$
  select (select decrypted_secret from vault.decrypted_secrets where id = c.access_secret_id),
         (select decrypted_secret from vault.decrypted_secrets where id = c.refresh_secret_id),
         c.access_expires_at, c.plan_usage
  from public.chatgpt_connections c where c.user_id = p_user and c.status = 'connected'
$$;

-- Odłączenie: usuwa sekrety z Vault i wiersz połączenia.
create function public.delete_chatgpt_connection(p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.chatgpt_connections;
begin
  select * into c from public.chatgpt_connections where user_id = p_user;
  if c.user_id is null then return; end if;
  delete from vault.secrets where id in (c.access_secret_id, c.refresh_secret_id);
  delete from public.chatgpt_connections where user_id = p_user;
end $$;

revoke all on function public.store_chatgpt_tokens(uuid, text, text, timestamptz, text, text) from public, anon, authenticated;
revoke all on function public.get_chatgpt_tokens(uuid) from public, anon, authenticated;
revoke all on function public.delete_chatgpt_connection(uuid) from public, anon, authenticated;
grant execute on function public.store_chatgpt_tokens(uuid, text, text, timestamptz, text, text) to service_role;
grant execute on function public.get_chatgpt_tokens(uuid) to service_role;
grant execute on function public.delete_chatgpt_connection(uuid) to service_role;
