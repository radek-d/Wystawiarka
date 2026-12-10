-- Numer oferty jako liczba: w Allegro nowsza oferta ma wyższy numer, więc sortujemy po nim „najnowsze”.
alter table public.offers add column offer_no bigint generated always as
  (case when allegro_offer_id ~ '^[0-9]{1,18}$' then allegro_offer_id::bigint end) stored;
create index offers_account_offer_no_idx on public.offers (allegro_account_id, offer_no desc) where archived_at is null;
