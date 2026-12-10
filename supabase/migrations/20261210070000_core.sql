-- Wystawiarka: schemat podstawowy (E0–E3).
-- Zasada: klient (rola authenticated) czyta i edytuje tylko to, do czego ma dostęp przez RLS.
-- Zmiany statusów po akceptacji, tokeny Allegro i operacje Allegro wykonuje wyłącznie serwer
-- (service_role) albo funkcje security definer, które same sprawdzają uprawnienia.

create schema if not exists private;
grant usage on schema private to authenticated, service_role;

-- ---------- Typy ----------
create type public.team_role as enum ('manager', 'admin', 'employee');
create type public.draft_status as enum (
  'DRAFT', 'PENDING_APPROVAL', 'NEEDS_FIX', 'APPROVED', 'CREATING',
  'CREATED_INACTIVE', 'PENDING_PUBLISH', 'ACTIVE', 'ERROR', 'UNCERTAIN'
);
create type public.allegro_env as enum ('sandbox', 'production');

-- ---------- Użytkownicy i dostęp ----------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null default '',
  email text,
  created_at timestamptz not null default now()
);

create table public.team_memberships (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  role public.team_role not null,
  created_at timestamptz not null default now()
);

create table public.allegro_accounts (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[a-z0-9-]+$'),
  name text not null,
  app_slot smallint not null unique check (app_slot in (1, 2)),
  environment public.allegro_env not null default 'sandbox',
  created_at timestamptz not null default now()
);

create table public.account_access (
  user_id uuid not null references public.profiles (id) on delete cascade,
  allegro_account_id uuid not null references public.allegro_accounts (id) on delete cascade,
  primary key (user_id, allegro_account_id)
);

-- Nowy użytkownik Auth → profil.
create function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data ->> 'full_name', ''));
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.handle_new_user();

-- ---------- Funkcje uprawnień (używane w RLS i w funkcjach) ----------
create function private.user_role() returns public.team_role
language sql stable security definer set search_path = '' as $$
  select role from public.team_memberships where user_id = (select auth.uid())
$$;

create function private.is_full_access() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select role in ('manager', 'admin') from public.team_memberships where user_id = (select auth.uid())), false)
$$;

create function private.is_member() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.team_memberships where user_id = (select auth.uid()))
$$;

create function private.has_account(acc uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.account_access a
    join public.team_memberships m on m.user_id = a.user_id
    where a.user_id = (select auth.uid()) and a.allegro_account_id = acc
  )
$$;

grant execute on function private.user_role(), private.is_full_access(), private.is_member(), private.has_account(uuid) to authenticated;

-- ---------- Konta Allegro: połączenia i OAuth (tylko serwer) ----------
create table public.allegro_connections (
  allegro_account_id uuid primary key references public.allegro_accounts (id) on delete cascade,
  status text not null default 'disconnected' check (status in ('connected', 'disconnected', 'expired', 'error')),
  access_secret_id uuid,   -- vault.secrets
  refresh_secret_id uuid,  -- vault.secrets
  access_expires_at timestamptz,
  seller_login text,
  seller_id text,
  last_error text,
  connected_by uuid references public.profiles (id),
  updated_at timestamptz not null default now()
);

create table public.oauth_states (
  state text primary key,
  allegro_account_id uuid not null references public.allegro_accounts (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  code_verifier text not null,
  created_at timestamptz not null default now()
);

-- Tokeny szyfrowane w Supabase Vault; funkcje dostępne tylko dla service_role.
create function private.store_allegro_tokens(acc uuid, access_token text, refresh_token text, expires_at timestamptz,
  p_seller_id text, p_seller_login text, p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare a uuid; r uuid; c public.allegro_connections;
begin
  select * into c from public.allegro_connections where allegro_account_id = acc;
  if c.access_secret_id is null then
    a := vault.create_secret(access_token, 'allegro_access_' || acc::text);
    r := vault.create_secret(refresh_token, 'allegro_refresh_' || acc::text);
  else
    perform vault.update_secret(c.access_secret_id, access_token);
    perform vault.update_secret(c.refresh_secret_id, refresh_token);
    a := c.access_secret_id; r := c.refresh_secret_id;
  end if;
  insert into public.allegro_connections as x (allegro_account_id, status, access_secret_id, refresh_secret_id,
    access_expires_at, seller_id, seller_login, last_error, connected_by, updated_at)
  values (acc, 'connected', a, r, expires_at, p_seller_id, p_seller_login, null, p_user, now())
  on conflict (allegro_account_id) do update set status = 'connected', access_secret_id = a, refresh_secret_id = r,
    access_expires_at = expires_at, seller_id = coalesce(p_seller_id, x.seller_id),
    seller_login = coalesce(p_seller_login, x.seller_login), last_error = null,
    connected_by = coalesce(p_user, x.connected_by), updated_at = now();
end $$;

create function private.get_allegro_tokens(acc uuid)
returns table (access_token text, refresh_token text, access_expires_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select (select decrypted_secret from vault.decrypted_secrets where id = c.access_secret_id),
         (select decrypted_secret from vault.decrypted_secrets where id = c.refresh_secret_id),
         c.access_expires_at
  from public.allegro_connections c where c.allegro_account_id = acc and c.status = 'connected'
$$;

revoke all on function private.store_allegro_tokens(uuid, text, text, timestamptz, text, text, uuid) from public, anon, authenticated;
revoke all on function private.get_allegro_tokens(uuid) from public, anon, authenticated;
grant execute on function private.store_allegro_tokens(uuid, text, text, timestamptz, text, text, uuid) to service_role;
grant execute on function private.get_allegro_tokens(uuid) to service_role;

-- Publiczne RPC wołane przez serwer (service_role) — opakowania nad private.
create function public.store_allegro_tokens(acc uuid, access_token text, refresh_token text, expires_at timestamptz,
  p_seller_id text default null, p_seller_login text default null, p_user uuid default null)
returns void language sql security definer set search_path = '' as $$
  select private.store_allegro_tokens(acc, access_token, refresh_token, expires_at, p_seller_id, p_seller_login, p_user)
$$;
create function public.get_allegro_tokens(acc uuid)
returns table (access_token text, refresh_token text, access_expires_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select * from private.get_allegro_tokens(acc)
$$;
revoke all on function public.store_allegro_tokens(uuid, text, text, timestamptz, text, text, uuid) from public, anon, authenticated;
revoke all on function public.get_allegro_tokens(uuid) from public, anon, authenticated;
grant execute on function public.store_allegro_tokens(uuid, text, text, timestamptz, text, text, uuid) to service_role;
grant execute on function public.get_allegro_tokens(uuid) to service_role;

-- Stan połączeń dla klienta (bez identyfikatorów sekretów), tylko dla kont z dostępem.
create function public.allegro_connection_status()
returns table (allegro_account_id uuid, status text, access_expires_at timestamptz, seller_login text,
  last_error text, updated_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select c.allegro_account_id, c.status, c.access_expires_at, c.seller_login, c.last_error, c.updated_at
  from public.allegro_connections c
  where private.has_account(c.allegro_account_id)
$$;
revoke all on function public.allegro_connection_status() from public, anon;
grant execute on function public.allegro_connection_status() to authenticated;

-- ---------- Ustawienia ----------
create table public.seller_defaults (
  allegro_account_id uuid not null references public.allegro_accounts (id) on delete cascade,
  key text not null check (key in ('shipping_rates', 'handling_time', 'return_policy', 'implied_warranty', 'warranty',
    'responsible_person', 'responsible_producer', 'location')),
  value_id text not null,
  value_name text not null,
  updated_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  primary key (allegro_account_id, key)
);

create table public.pricing_settings (
  id smallint primary key default 1 check (id = 1),
  delivery_fee_gross numeric(10, 2) not null default 0,   -- D3: opłata Smart do podania później
  thresholds jsonb not null default '[{"fromGross":0,"minMarginPct":20},{"fromGross":500,"minMarginPct":15},{"fromGross":1000,"minMarginPct":10}]',
  updated_by uuid references public.profiles (id),
  updated_at timestamptz not null default now()
);
insert into public.pricing_settings default values;

-- ---------- Produkty i źródła Amazon ----------
create table public.products (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  model text,
  variant text,
  pack_quantity int,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);

create table public.amazon_sources (
  id uuid primary key default gen_random_uuid(),
  product_id uuid references public.products (id) on delete set null,
  marketplace text not null,           -- np. amazon.pl
  asin text,
  url_normalized text not null,
  role text not null default 'primary' check (role in ('primary', 'backup', 'ended')),
  last_price numeric(12, 2),
  currency text,
  price_read_at timestamptz,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  unique (url_normalized)
);
create unique index amazon_sources_market_asin on public.amazon_sources (marketplace, asin) where asin is not null;

-- ---------- Szkice ----------
create table public.drafts (
  id uuid primary key default gen_random_uuid(),
  allegro_account_id uuid not null references public.allegro_accounts (id),
  status public.draft_status not null default 'DRAFT',
  amazon_source_id uuid references public.amazon_sources (id),
  amazon_url text,
  source_data jsonb not null default '{}',          -- dane z importu / wklejone (fakty o produkcie)
  title text,
  content jsonb,                                     -- {benefits:[{heading,body}x4], specification, packageContents?, faq:[]}
  category_id text,
  category_name text,
  category_path text,
  category_confirmed boolean not null default false,
  parameters jsonb not null default '[]',            -- [{id, values?, valuesIds?, rangeValue?}]
  product_set jsonb,                                 -- dopasowanie katalogowe
  price_gross numeric(12, 2),
  purchase_gross numeric(12, 2),
  purchase_currency text,
  purchase_read_at timestamptz,
  stock int not null default 1 check (stock >= 0),
  calculation jsonb,                                 -- migawka kalkulacji: wejście, wynik, źródło prowizji, wersja
  overrides jsonb not null default '{}',             -- wartości ustawień zmienione dla tego szkicu
  image_set_version int not null default 0,
  allegro_offer_id text,
  last_error text,
  created_by uuid not null references public.profiles (id) default auth.uid(),
  updated_by uuid references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index drafts_account_status on public.drafts (allegro_account_id, status, updated_at desc);

create table public.draft_images (
  id uuid primary key default gen_random_uuid(),
  draft_id uuid not null references public.drafts (id) on delete cascade,
  position int not null,
  storage_path text not null,          -- wersja do wysyłki (po edycji)
  original_path text,                  -- oryginał
  source text not null check (source in ('amazon', 'upload')),
  source_url text,
  allegro_url text,                    -- po uploadzie do Allegro
  added_by uuid not null references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now()
);
create index draft_images_draft on public.draft_images (draft_id, position);

create table public.image_reviews (
  id uuid primary key default gen_random_uuid(),
  draft_id uuid not null references public.drafts (id) on delete cascade,
  image_set_version int not null,
  reviewed_by uuid not null references public.profiles (id),
  reviewed_at timestamptz not null default now()
);

create table public.approvals (
  id uuid primary key default gen_random_uuid(),
  subject_type text not null check (subject_type in ('draft_create', 'draft_publish', 'price_change')),
  subject_id uuid not null,
  allegro_account_id uuid not null references public.allegro_accounts (id),
  scope jsonb not null,               -- co dokładnie zaakceptowano (wartości, wersje)
  approved_by uuid not null references public.profiles (id),
  approved_at timestamptz not null default now()
);

create table public.allegro_operations (
  id uuid primary key default gen_random_uuid(),
  approval_id uuid references public.approvals (id),
  allegro_account_id uuid not null references public.allegro_accounts (id),
  draft_id uuid references public.drafts (id),
  kind text not null check (kind in ('create_offer', 'publish_offer', 'change_price')),
  idempotency_key text not null unique,
  status text not null default 'pending' check (status in ('pending', 'sent', 'confirmed', 'failed', 'uncertain')),
  allegro_offer_id text,
  request jsonb,
  response jsonb,
  error text,
  attempts int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.offers (
  id uuid primary key default gen_random_uuid(),
  allegro_account_id uuid not null references public.allegro_accounts (id),
  allegro_offer_id text not null,
  draft_id uuid references public.drafts (id),
  product_id uuid references public.products (id),
  amazon_source_id uuid references public.amazon_sources (id),
  amazon_url text,
  title text,
  status text,                         -- stan z Allegro: INACTIVE, ACTIVE, ENDED…
  price_gross numeric(12, 2),
  category_id text,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (allegro_account_id, allegro_offer_id)
);

-- ---------- AI, zdarzenia pracy, diagnostyka ----------
create table public.ai_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles (id) default auth.uid(),
  draft_id uuid references public.drafts (id) on delete set null,
  kind text not null check (kind in ('generate_offer', 'suggest_categories', 'suggest_parameters', 'summarize_research')),
  model text not null,
  input_hash text not null,
  output jsonb,
  input_tokens int,
  output_tokens int,
  error text,
  created_at timestamptz not null default now()
);
create index ai_jobs_cache on public.ai_jobs (kind, input_hash) where error is null;

create table public.work_events (
  id bigint generated always as identity primary key,
  allegro_account_id uuid references public.allegro_accounts (id),
  draft_id uuid references public.drafts (id) on delete cascade,
  kind text not null check (kind in ('import', 'draft_created', 'image_review', 'returned_for_fix', 'approved', 'offer_created', 'published')),
  reason text,
  first_review_result text check (first_review_result in ('ready', 'needs_fix')),
  user_id uuid references public.profiles (id),
  created_at timestamptz not null default now()
);

create table public.diagnostic_events (
  id bigint generated always as identity primary key,
  module text not null,
  code text not null,
  message text not null,
  allegro_account_id uuid references public.allegro_accounts (id),
  ref jsonb not null default '{}',
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  occurrences int not null default 1,
  resolved_at timestamptz
);

-- ---------- Strażnicy zmian ----------
-- Klient (authenticated) może edytować szkic tylko przed akceptacją i nie zmienia pól zarezerwowanych dla serwera.
create function private.guard_draft_write() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user not in ('authenticated', 'anon') then
    new.updated_at := now();
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.status not in ('DRAFT', 'PENDING_APPROVAL') or new.allegro_offer_id is not null or new.image_set_version <> 0
       or new.created_by is distinct from auth.uid() then
      raise exception 'Niedozwolony zapis szkicu' using errcode = '42501';
    end if;
  else
    if old.status not in ('DRAFT', 'PENDING_APPROVAL', 'NEEDS_FIX', 'ERROR') then
      raise exception 'Szkic po akceptacji nie może być edytowany (status %)', old.status using errcode = '42501';
    end if;
    if new.status not in ('DRAFT', 'PENDING_APPROVAL')
       or new.allegro_account_id <> old.allegro_account_id
       or new.allegro_offer_id is distinct from old.allegro_offer_id
       or new.image_set_version <> old.image_set_version
       or new.created_by <> old.created_by then
      raise exception 'Niedozwolona zmiana pól szkicu' using errcode = '42501';
    end if;
  end if;
  new.updated_by := auth.uid();
  new.updated_at := now();
  return new;
end $$;
create trigger drafts_guard before insert or update on public.drafts
  for each row execute function private.guard_draft_write();

-- Każda zmiana zestawu zdjęć tworzy nową wersję (unieważnia przegląd).
create function private.bump_image_set_version() returns trigger
language plpgsql security definer set search_path = '' as $$
declare d uuid := coalesce(new.draft_id, old.draft_id); s public.draft_status;
begin
  select status into s from public.drafts where id = d;
  if coalesce(auth.role(), '') <> 'service_role' and s not in ('DRAFT', 'PENDING_APPROVAL', 'NEEDS_FIX', 'ERROR') then
    raise exception 'Zdjęć zaakceptowanego szkicu nie można zmieniać' using errcode = '42501';
  end if;
  update public.drafts set image_set_version = image_set_version + 1, updated_at = now() where id = d;
  return coalesce(new, old);
end $$;

create trigger draft_images_version after insert or update or delete on public.draft_images
  for each row execute function private.bump_image_set_version();

-- ---------- Operacje z regułą akceptacji (sprawdzane w bazie, niezależnie od UI) ----------

-- Potwierdzenie ręcznego przeglądu bieżącego zestawu zdjęć.
create function public.confirm_image_review(p_draft uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare d public.drafts; n int;
begin
  select * into d from public.drafts where id = p_draft for update;
  if d.id is null or not private.has_account(d.allegro_account_id) then
    raise exception 'Brak dostępu do szkicu' using errcode = '42501';
  end if;
  if d.status not in ('DRAFT', 'PENDING_APPROVAL', 'NEEDS_FIX', 'ERROR') then
    raise exception 'Szkic nie jest w edycji' using errcode = 'P0001';
  end if;
  select count(*) into n from public.draft_images where draft_id = p_draft;
  if n < 1 then raise exception 'Dodaj co najmniej jedno zdjęcie' using errcode = 'P0001'; end if;
  insert into public.image_reviews (draft_id, image_set_version, reviewed_by) values (p_draft, d.image_set_version, auth.uid());
  insert into public.work_events (allegro_account_id, draft_id, kind, user_id)
  values (d.allegro_account_id, p_draft, 'image_review', auth.uid());
end $$;

create function private.image_review_valid(p_draft uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.image_reviews r join public.drafts d on d.id = r.draft_id
    where r.draft_id = p_draft and r.image_set_version = d.image_set_version
  ) and exists (select 1 from public.draft_images where draft_id = p_draft)
$$;
grant execute on function private.image_review_valid(uuid) to authenticated;

-- Zwrot do poprawy z powodem (wskaźniki pracy).
create function public.return_draft_for_fix(p_draft uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare d public.drafts; is_first boolean;
begin
  select * into d from public.drafts where id = p_draft for update;
  if d.id is null or not private.has_account(d.allegro_account_id) then
    raise exception 'Brak dostępu do szkicu' using errcode = '42501';
  end if;
  if d.status <> 'PENDING_APPROVAL' then raise exception 'Szkic nie czeka na akceptację' using errcode = 'P0001'; end if;
  if p_reason not in ('images', 'category', 'parameters', 'price', 'content', 'other') then
    raise exception 'Nieznany powód' using errcode = '22023';
  end if;
  is_first := not exists (select 1 from public.work_events where draft_id = p_draft and first_review_result is not null);
  update public.drafts set status = 'NEEDS_FIX' where id = p_draft;
  insert into public.work_events (allegro_account_id, draft_id, kind, reason, first_review_result, user_id)
  values (d.allegro_account_id, p_draft, 'returned_for_fix', p_reason, case when is_first then 'needs_fix' end, auth.uid());
end $$;

-- Akceptacja szkicu: jedyna droga do statusu APPROVED. Ponownie sprawdza dostęp, kompletność,
-- przegląd zdjęć bieżącej wersji i aktualność danych, które widział akceptujący.
create function public.approve_draft(p_draft uuid, p_expected_updated_at timestamptz, p_price numeric)
returns uuid language plpgsql security definer set search_path = '' as $$
declare d public.drafts; approval uuid; is_first boolean;
begin
  select * into d from public.drafts where id = p_draft for update;
  if d.id is null or not private.has_account(d.allegro_account_id) then
    raise exception 'Brak dostępu do konta tego szkicu' using errcode = '42501';
  end if;
  if d.status <> 'PENDING_APPROVAL' then
    raise exception 'Szkic nie czeka na akceptację (status %)', d.status using errcode = 'P0001';
  end if;
  if date_trunc('milliseconds', d.updated_at) <> date_trunc('milliseconds', p_expected_updated_at) then
    raise exception 'STALE: szkic zmienił się w trakcie akceptacji, odśwież podgląd' using errcode = 'P0001';
  end if;
  if d.price_gross is null or d.price_gross <> p_price then
    raise exception 'STALE: cena różni się od zatwierdzanej' using errcode = 'P0001';
  end if;
  if d.title is null or length(d.title) > 75 or d.content is null or d.category_id is null
     or not d.category_confirmed or d.calculation is null or d.purchase_gross is null then
    raise exception 'Szkic ma braki — uzupełnij tytuł, treść, kategorię i kalkulację' using errcode = 'P0001';
  end if;
  if not private.image_review_valid(p_draft) then
    raise exception 'Zdjęcia wymagają ręcznego przeglądu bieżącej wersji' using errcode = 'P0001';
  end if;

  insert into public.approvals (subject_type, subject_id, allegro_account_id, scope, approved_by)
  values ('draft_create', p_draft, d.allegro_account_id,
    jsonb_build_object('price_gross', d.price_gross, 'title', d.title, 'category_id', d.category_id,
      'image_set_version', d.image_set_version, 'draft_updated_at', d.updated_at, 'calculation', d.calculation),
    auth.uid())
  returning id into approval;

  update public.drafts set status = 'APPROVED', last_error = null where id = p_draft;
  is_first := not exists (select 1 from public.work_events where draft_id = p_draft and first_review_result is not null);
  insert into public.work_events (allegro_account_id, draft_id, kind, first_review_result, user_id)
  values (d.allegro_account_id, p_draft, 'approved', case when is_first then 'ready' end, auth.uid());
  return approval;
end $$;

revoke all on function public.approve_draft(uuid, timestamptz, numeric) from public, anon;
revoke all on function public.confirm_image_review(uuid) from public, anon;
revoke all on function public.return_draft_for_fix(uuid, text) from public, anon;
grant execute on function public.approve_draft(uuid, timestamptz, numeric), public.confirm_image_review(uuid),
  public.return_draft_for_fix(uuid, text) to authenticated;

-- ---------- RLS ----------
alter table public.profiles enable row level security;
alter table public.team_memberships enable row level security;
alter table public.allegro_accounts enable row level security;
alter table public.account_access enable row level security;
alter table public.allegro_connections enable row level security;
alter table public.oauth_states enable row level security;
alter table public.seller_defaults enable row level security;
alter table public.pricing_settings enable row level security;
alter table public.products enable row level security;
alter table public.amazon_sources enable row level security;
alter table public.drafts enable row level security;
alter table public.draft_images enable row level security;
alter table public.image_reviews enable row level security;
alter table public.approvals enable row level security;
alter table public.allegro_operations enable row level security;
alter table public.offers enable row level security;
alter table public.ai_jobs enable row level security;
alter table public.work_events enable row level security;
alter table public.diagnostic_events enable row level security;

create policy profiles_read on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select private.is_member()));
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy memberships_read on public.team_memberships for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_member()));
create policy memberships_admin on public.team_memberships for all to authenticated
  using ((select private.is_full_access())) with check ((select private.is_full_access()));

create policy accounts_read on public.allegro_accounts for select to authenticated
  using (private.has_account(id) or (select private.is_full_access()));

create policy access_read on public.account_access for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_full_access()));
create policy access_admin on public.account_access for all to authenticated
  using ((select private.is_full_access())) with check ((select private.is_full_access()));

-- allegro_connections, oauth_states: brak polityk = tylko service_role.

create policy defaults_read on public.seller_defaults for select to authenticated
  using (private.has_account(allegro_account_id));
create policy defaults_admin on public.seller_defaults for all to authenticated
  using ((select private.is_full_access()) and private.has_account(allegro_account_id))
  with check ((select private.is_full_access()) and private.has_account(allegro_account_id));

create policy pricing_read on public.pricing_settings for select to authenticated using ((select private.is_member()));
create policy pricing_admin on public.pricing_settings for update to authenticated
  using ((select private.is_full_access())) with check ((select private.is_full_access()));

create policy products_read on public.products for select to authenticated using ((select private.is_member()));
create policy products_insert on public.products for insert to authenticated
  with check ((select private.is_member()) and created_by = (select auth.uid()));
create policy sources_read on public.amazon_sources for select to authenticated using ((select private.is_member()));
create policy sources_insert on public.amazon_sources for insert to authenticated
  with check ((select private.is_member()) and created_by = (select auth.uid()));
create policy sources_update on public.amazon_sources for update to authenticated
  using ((select private.is_member())) with check ((select private.is_member()));

create policy drafts_read on public.drafts for select to authenticated using (private.has_account(allegro_account_id));
create policy drafts_insert on public.drafts for insert to authenticated with check (private.has_account(allegro_account_id));
create policy drafts_update on public.drafts for update to authenticated
  using (private.has_account(allegro_account_id)) with check (private.has_account(allegro_account_id));
create policy drafts_delete on public.drafts for delete to authenticated
  using ((select private.is_full_access()) and private.has_account(allegro_account_id) and allegro_offer_id is null);

create policy images_all on public.draft_images for all to authenticated
  using (exists (select 1 from public.drafts d where d.id = draft_id and private.has_account(d.allegro_account_id)))
  with check (exists (select 1 from public.drafts d where d.id = draft_id and private.has_account(d.allegro_account_id))
    and added_by = (select auth.uid()));

create policy reviews_read on public.image_reviews for select to authenticated
  using (exists (select 1 from public.drafts d where d.id = draft_id and private.has_account(d.allegro_account_id)));
create policy approvals_read on public.approvals for select to authenticated using (private.has_account(allegro_account_id));
create policy operations_read on public.allegro_operations for select to authenticated using (private.has_account(allegro_account_id));
create policy offers_read on public.offers for select to authenticated using (private.has_account(allegro_account_id));

create policy ai_jobs_read on public.ai_jobs for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_full_access()));
create policy ai_jobs_insert on public.ai_jobs for insert to authenticated
  with check (user_id = (select auth.uid()) and (select private.is_member()));

create policy work_events_read on public.work_events for select to authenticated
  using (private.has_account(allegro_account_id));
create policy work_events_insert on public.work_events for insert to authenticated
  with check (user_id = (select auth.uid()) and private.has_account(allegro_account_id) and kind in ('import', 'draft_created'));

create policy diagnostics_read on public.diagnostic_events for select to authenticated using ((select private.is_full_access()));

-- ---------- Storage: prywatne zdjęcia, ścieżka {account_id}/{draft_id}/{plik} ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('product-images', 'product-images', false, 15728640, array['image/jpeg', 'image/png', 'image/webp', 'image/avif'])
on conflict (id) do nothing;

create function private.storage_account_ok(object_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.account_access a
    where a.user_id = (select auth.uid()) and a.allegro_account_id::text = split_part(object_name, '/', 1)
  )
$$;
grant execute on function private.storage_account_ok(text) to authenticated;

create policy images_storage_read on storage.objects for select to authenticated
  using (bucket_id = 'product-images' and private.storage_account_ok(name));
create policy images_storage_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'product-images' and private.storage_account_ok(name));
create policy images_storage_update on storage.objects for update to authenticated
  using (bucket_id = 'product-images' and private.storage_account_ok(name));
create policy images_storage_delete on storage.objects for delete to authenticated
  using (bucket_id = 'product-images' and private.storage_account_ok(name));

-- ---------- Dane startowe: dwa konta sprzedawcy ----------
insert into public.allegro_accounts (code, name, app_slot, environment) values
  ('tomify', 'Tomify', 1, 'sandbox'),
  ('movimento', 'Movimento', 2, 'sandbox');
