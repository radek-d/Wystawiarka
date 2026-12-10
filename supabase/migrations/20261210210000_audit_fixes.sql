-- Poprawki z audytu (10.12.2026).

-- 1. Ścieżki plików zdjęć muszą należeć do konta i szkicu wpisu (inaczej serwer mógłby skopiować lub usunąć plik innego konta).
create or replace function private.guard_image_write() returns trigger
language plpgsql set search_path = '' as $$
declare prefix text;
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'UPDATE' and (new.added_by <> old.added_by or new.draft_id <> old.draft_id) then
      raise exception 'Niedozwolona zmiana zdjęcia' using errcode = '42501';
    end if;
    select d.allegro_account_id::text || '/' || d.id::text || '/' into prefix from public.drafts d where d.id = new.draft_id;
    if prefix is null or left(new.storage_path, length(prefix)) <> prefix
       or (new.original_path is not null and left(new.original_path, length(prefix)) <> prefix) then
      raise exception 'Niedozwolona ścieżka pliku zdjęcia' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
drop trigger draft_images_guard on public.draft_images;
create trigger draft_images_guard before insert or update on public.draft_images
  for each row execute function private.guard_image_write();

-- 2. Przegląd zdjęć potwierdza tylko wersję zestawu, którą osoba widziała.
drop function public.confirm_image_review(uuid);
create function public.confirm_image_review(p_draft uuid, p_expected_version int) returns void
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
  if d.image_set_version <> p_expected_version then
    raise exception 'STALE: zestaw zdjęć zmienił się — przejrzyj go ponownie' using errcode = 'P0001';
  end if;
  select count(*) into n from public.draft_images where draft_id = p_draft;
  if n < 1 then raise exception 'Dodaj co najmniej jedno zdjęcie' using errcode = 'P0001'; end if;
  insert into public.image_reviews (draft_id, image_set_version, reviewed_by) values (p_draft, d.image_set_version, auth.uid());
  insert into public.work_events (allegro_account_id, draft_id, kind, user_id)
  values (d.allegro_account_id, p_draft, 'image_review', auth.uid());
end $$;
revoke all on function public.confirm_image_review(uuid, int) from public, anon;
grant execute on function public.confirm_image_review(uuid, int) to authenticated;

-- 3. Akceptacja sprawdza, że kalkulacja dotyczy aktualnej ceny, kosztu i kategorii szkicu (klient nie może jej podmienić).
create or replace function private.calculation_matches(d public.drafts) returns boolean
language sql immutable set search_path = '' as $$
  select d.calculation is not null
    and (d.calculation->'input'->>'saleGross')::numeric = d.price_gross
    and (d.calculation->'input'->>'purchaseGross')::numeric = d.purchase_gross
    and d.calculation->'input'->>'categoryId' = d.category_id
$$;

create or replace function public.approve_draft(p_draft uuid, p_expected_updated_at timestamptz, p_price numeric)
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
  if not private.calculation_matches(d) then
    raise exception 'Kalkulacja nie odpowiada cenie, kosztowi lub kategorii szkicu — zapisz szkic ponownie' using errcode = 'P0001';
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

-- 4. Źródła Amazon zmienia tylko serwer (aplikacja nie aktualizuje ich z przeglądarki).
drop policy sources_update on public.amazon_sources;

-- 5. Zdarzenia pracy z przeglądarki tylko dla istniejącego szkicu z tego samego konta.
drop policy work_events_insert on public.work_events;
create policy work_events_insert on public.work_events for insert to authenticated
  with check (user_id = (select auth.uid()) and private.has_account(allegro_account_id) and kind in ('import', 'draft_created')
    and (draft_id is null or exists (select 1 from public.drafts d where d.id = draft_id and d.allegro_account_id = work_events.allegro_account_id)));
