-- Utwardzenie bezpieczeństwa i indeksy wydajnościowe (11.12.2026).
-- Migracja wyłącznie addytywna — nie zmienia sygnatur publicznych RPC ani typów kolumn.

-- 1. Rozszerzenie pg_trgm oraz ograniczenia CHECK na drafts i offers (NOT VALID + VALIDATE).
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'extensions') then
    create extension if not exists pg_trgm with schema extensions;
  else
    create extension if not exists pg_trgm;
  end if;
end $$;

alter table public.drafts
  add constraint drafts_amazon_url_https_check
    check (amazon_url is null or amazon_url ~ '^https://') not valid,
  add constraint drafts_source_data_size_check
    check (pg_column_size(source_data) <= 250000) not valid,
  add constraint drafts_content_size_check
    check (content is null or pg_column_size(content) <= 150000) not valid,
  add constraint drafts_parameters_size_check
    check (pg_column_size(parameters) <= 150000) not valid;

alter table public.drafts validate constraint drafts_amazon_url_https_check;
alter table public.drafts validate constraint drafts_source_data_size_check;
alter table public.drafts validate constraint drafts_content_size_check;
alter table public.drafts validate constraint drafts_parameters_size_check;

alter table public.offers
  add constraint offers_amazon_url_https_check
    check (amazon_url is null or amazon_url ~ '^https://') not valid;

alter table public.offers validate constraint offers_amazon_url_https_check;

-- 2. Ścisła walidacja ścieżek zdjęć w draft_images (blokada traversalu '..' i obcych prefiksów).
create or replace function private.guard_image_write() returns trigger
language plpgsql set search_path = '' as $$
declare pattern text;
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'UPDATE' and (new.added_by <> old.added_by or new.draft_id <> old.draft_id) then
      raise exception 'Niedozwolona zmiana zdjęcia' using errcode = '42501';
    end if;
    select '^' || d.allegro_account_id::text || '/' || d.id::text || '/[0-9a-f-]+\.jpg$'
      into pattern
      from public.drafts d
      where d.id = new.draft_id;
    if pattern is null
       or new.storage_path is null
       or new.storage_path !~ pattern
       or (new.original_path is not null and new.original_path !~ pattern) then
      raise exception 'Niedozwolona ścieżka pliku zdjęcia' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

-- 3. Utwardzenie private.storage_account_ok (wymaga członkostwa w team_memberships i formatu ścieżki)
--    oraz jawne WITH CHECK dla polityki images_storage_update.
create or replace function private.storage_account_ok(object_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select object_name ~ '^[0-9a-f-]+/[0-9a-f-]+/[0-9a-f-]+\.jpg$'
    and exists (
      select 1
      from public.account_access a
      join public.team_memberships m on m.user_id = a.user_id
      where a.user_id = (select auth.uid())
        and a.allegro_account_id::text = split_part(object_name, '/', 1)
    )
$$;

drop policy if exists images_storage_update on storage.objects;
create policy images_storage_update on storage.objects for update to authenticated
  using (bucket_id = 'product-images' and private.storage_account_ok(name))
  with check (bucket_id = 'product-images' and private.storage_account_ok(name));

-- 4. Ochrona profiles.email przed zmianą z klienta oraz blokada usunięcia ostatniego managera/admina.
create or replace function private.guard_profile_write() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon') and new.email is distinct from old.email then
    raise exception 'Nie można zmienić adresu e-mail profilu' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists profiles_guard on public.profiles;
create trigger profiles_guard before update on public.profiles
  for each row execute function private.guard_profile_write();

create or replace function private.guard_last_full_access() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.team_memberships where role in ('manager', 'admin')
  ) then
    raise exception 'Musi pozostać co najmniej jedna osoba z pełnym dostępem (manager lub admin)' using errcode = '42501';
  end if;
  return null;
end $$;

drop trigger if exists team_memberships_guard_last_full_access on public.team_memberships;
create trigger team_memberships_guard_last_full_access
  after update or delete on public.team_memberships
  for each statement execute function private.guard_last_full_access();

-- 5. Rozbicie polityk FOR ALL na osobne INSERT / UPDATE / DELETE (bez duplikowania SELECT).
drop policy if exists memberships_admin on public.team_memberships;
create policy memberships_admin_insert on public.team_memberships for insert to authenticated
  with check ((select private.is_full_access()));
create policy memberships_admin_update on public.team_memberships for update to authenticated
  using ((select private.is_full_access())) with check ((select private.is_full_access()));
create policy memberships_admin_delete on public.team_memberships for delete to authenticated
  using ((select private.is_full_access()));

drop policy if exists access_admin on public.account_access;
create policy access_admin_insert on public.account_access for insert to authenticated
  with check ((select private.is_full_access()));
create policy access_admin_update on public.account_access for update to authenticated
  using ((select private.is_full_access())) with check ((select private.is_full_access()));
create policy access_admin_delete on public.account_access for delete to authenticated
  using ((select private.is_full_access()));

drop policy if exists defaults_admin on public.seller_defaults;
create policy defaults_admin_insert on public.seller_defaults for insert to authenticated
  with check ((select private.is_full_access()) and private.has_account(allegro_account_id));
create policy defaults_admin_update on public.seller_defaults for update to authenticated
  using ((select private.is_full_access()) and private.has_account(allegro_account_id))
  with check ((select private.is_full_access()) and private.has_account(allegro_account_id));
create policy defaults_admin_delete on public.seller_defaults for delete to authenticated
  using ((select private.is_full_access()) and private.has_account(allegro_account_id));

-- 6. Usunięcie przestarzałego auth.role() z bump_image_set_version, bezpieczny cast w calculation_matches
--    oraz blokada FOR UPDATE i unikalne nazwy sekretów w store_allegro_tokens.
create or replace function private.bump_image_set_version() returns trigger
language plpgsql security definer set search_path = '' as $$
declare d uuid := coalesce(new.draft_id, old.draft_id); s public.draft_status;
begin
  select status into s from public.drafts where id = d;
  if (current_user in ('authenticated', 'anon') or current_setting('role', true) in ('authenticated', 'anon'))
     and s not in ('DRAFT', 'PENDING_APPROVAL', 'NEEDS_FIX', 'ERROR') then
    raise exception 'Zdjęć zaakceptowanego szkicu nie można zmieniać' using errcode = '42501';
  end if;
  update public.drafts set image_set_version = image_set_version + 1, updated_at = now() where id = d;
  return coalesce(new, old);
end $$;

create or replace function private.calculation_matches(d public.drafts) returns boolean
language sql immutable set search_path = '' as $$
  select d.calculation is not null
    and coalesce(d.calculation->'input'->>'saleGross', '') ~ '^-?[0-9]+(\.[0-9]+)?$'
    and coalesce(d.calculation->'input'->>'purchaseGross', '') ~ '^-?[0-9]+(\.[0-9]+)?$'
    and (case when coalesce(d.calculation->'input'->>'saleGross', '') ~ '^-?[0-9]+(\.[0-9]+)?$'
              then (d.calculation->'input'->>'saleGross')::numeric end) = d.price_gross
    and (case when coalesce(d.calculation->'input'->>'purchaseGross', '') ~ '^-?[0-9]+(\.[0-9]+)?$'
              then (d.calculation->'input'->>'purchaseGross')::numeric end) = d.purchase_gross
    and d.calculation->'input'->>'categoryId' = d.category_id
$$;

create or replace function private.store_allegro_tokens(acc uuid, access_token text, refresh_token text, expires_at timestamptz,
  p_seller_id text, p_seller_login text, p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare a uuid; r uuid; c public.allegro_connections;
begin
  select * into c from public.allegro_connections where allegro_account_id = acc for update;
  if c.access_secret_id is null then
    a := vault.create_secret(access_token, 'allegro_access_' || acc::text || '_' || pg_catalog.gen_random_uuid()::text);
    r := vault.create_secret(refresh_token, 'allegro_refresh_' || acc::text || '_' || pg_catalog.gen_random_uuid()::text);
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

-- 7. Indeksy wydajnościowe dla rejestru ofert, przeglądów zdjęć, zdarzeń, operacji, akceptacji i dostępu.
do $$
declare trgm_schema text;
begin
  select n.nspname into trgm_schema
  from pg_extension e
  join pg_namespace n on n.oid = e.extnamespace
  where e.extname = 'pg_trgm';
  if trgm_schema is not null then
    execute format(
      'create index if not exists offers_title_trgm_idx on public.offers using gin (title %I.gin_trgm_ops)',
      trgm_schema
    );
  end if;
end $$;

create index if not exists offers_account_updated_idx
  on public.offers (allegro_account_id, updated_at desc) where archived_at is null;
create index if not exists offers_account_status_offer_no_idx
  on public.offers (allegro_account_id, status, offer_no desc) where archived_at is null;
create index if not exists offers_account_own_idx
  on public.offers (allegro_account_id, offer_no desc) where archived_at is null and draft_id is not null;
create index if not exists image_reviews_draft_ver_idx
  on public.image_reviews (draft_id, image_set_version);
create index if not exists work_events_draft_idx
  on public.work_events (draft_id) where draft_id is not null;
create index if not exists allegro_operations_draft_idx
  on public.allegro_operations (draft_id, created_at desc) where draft_id is not null;
create index if not exists approvals_subject_idx
  on public.approvals (subject_type, subject_id, approved_at desc);
create index if not exists account_access_account_idx
  on public.account_access (allegro_account_id);
