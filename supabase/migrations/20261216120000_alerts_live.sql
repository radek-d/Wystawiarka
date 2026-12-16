-- Alerty na żywo i mniej pracy dla bazy. Tylko nowe elementy, bez zmian w danych.

-- 1. Oferty z linkiem Amazon to kilkadziesiąt z ponad 30 tysięcy; bez indeksu baza przeglądała wszystkie.
create index offers_with_amazon_idx on public.offers (allegro_account_id) where amazon_url is not null;

-- 2. Dane do alertów konta jednym zapytaniem zamiast dziewięciu. Prawa zalogowanej osoby (RLS) obowiązują jak dotąd.
create function public.alerts_data(p_account uuid) returns json
language sql stable security invoker set search_path to '' as $$
  select json_build_object(
    'drafts', (select coalesce(json_agg(x), '[]') from (
      select id, title, status, last_error, allegro_offer_id, updated_at, calculation
      from public.drafts where allegro_account_id = p_account order by updated_at desc limit 1000) x),
    'deliveries', (select coalesce(json_agg(x), '[]') from (
      select draft_id, delivery_date, handling_time, read_at, checked_at, error
      from public.draft_delivery where allegro_account_id = p_account) x),
    'ops', (select coalesce(json_agg(x), '[]') from (
      select id, draft_id, allegro_offer_id, status, error, request, created_at
      from public.allegro_operations where allegro_account_id = p_account and kind = 'set_handling_time' and created_at >= now() - interval '30 days'
      order by created_at desc limit 300) x),
    'prices', (select coalesce(json_agg(x), '[]') from (
      select a.offer_id, a.price, a.price_read_at, a.prev_price, a.price_changed_at, a.checked_at, a.error, a.sale_gross, a.margin_pct, a.profit_net,
        a.below_threshold, a.suggested_price, a.delivery_date,
        (select row_to_json(o) from (select title, allegro_offer_id, draft_id, status, price_gross, handling_time from public.offers where id = a.offer_id) o) as offers
      from public.offer_amazon a where a.allegro_account_id = p_account limit 2000) x),
    'proposals', (select coalesce(json_agg(x), '[]') from (
      select p.id, p.offer_id, p.status, p.current_price, p.final_price, p.error, p.decided_at, p.created_at,
        (select row_to_json(o) from (select title, allegro_offer_id, draft_id from public.offers where id = p.offer_id) o) as offers,
        (select row_to_json(u) from (select full_name, email from public.profiles where id = p.decided_by) u) as profiles
      from public.price_proposals p where p.allegro_account_id = p_account and p.created_at >= now() - interval '30 days'
      order by p.created_at desc limit 1000) x),
    'own', (select coalesce(json_agg(x), '[]') from (
      select id, draft_id, handling_time, status
      from public.offers where allegro_account_id = p_account and draft_id is not null limit 1000) x),
    'manual', (select coalesce(json_agg(x), '[]') from (
      select id, title, allegro_offer_id, draft_id, status, price_gross, price_manual_at, price_manual_from, price_manual_kept_at, price_manual_kept_cost
      from public.offers where allegro_account_id = p_account and price_manual_at is not null limit 1000) x),
    'sync', (select row_to_json(x) from (
      select last_sync_at, last_error, updated_at from public.allegro_sync_state where allegro_account_id = p_account) x),
    'reads', (select coalesce(json_agg(x), '[]') from (
      select alert_id, version from public.alert_reads where allegro_account_id = p_account order by read_at desc limit 1000) x)
  )
$$;
revoke all on function public.alerts_data(uuid) from public, anon;
grant execute on function public.alerts_data(uuid) to authenticated;

-- 3. Sygnał o zmianie dla otwartej strony (Supabase Realtime sprawdza RLS każdej osoby). Bez offers i drafts: zmieniają się
-- tysiącami przy synchronizacji i autozapisie, a ich alerty odświeża koniec synchronizacji albo sprawdzenie co 2 minuty.
alter publication supabase_realtime add table public.offer_amazon, public.draft_delivery, public.price_proposals, public.allegro_operations, public.allegro_sync_state;
