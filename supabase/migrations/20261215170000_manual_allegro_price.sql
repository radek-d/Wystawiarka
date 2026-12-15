-- Cena ustawiona w Allegro poza Wystawiarką (ręcznie lub innym narzędziem). Wystawiarka jej nie poprawia, tylko pyta, czy ma zostać.
alter table public.offers
  add column price_manual_at timestamptz,          -- kiedy to zauważono; null: cena pochodzi z Wystawiarki albo oferta nie jest wyceniana
  add column price_manual_from numeric(12, 2),     -- cena przed zmianą; null: stara oferta, której cena od początku pochodzi z Allegro
  add column price_manual_kept_at timestamptz,     -- decyzja „zostaw tę cenę”
  add column price_manual_kept_by uuid references public.profiles (id) on delete set null,
  add column price_manual_kept_cost numeric(12, 2); -- koszt zakupu w chwili decyzji: po jego zmianie pytamy ponownie
create index offers_price_manual_idx on public.offers (allegro_account_id) where price_manual_at is not null;
create index offers_price_manual_kept_by_idx on public.offers (price_manual_kept_by) where price_manual_kept_by is not null;

-- Wyzwalacz zamiast kodu aplikacji, bo cenę z Allegro zapisuje kilka miejsc (zdarzenia, pełny import, okno ceny, edycja, archiwum).
-- Cena wysłana przez Wystawiarkę ma operację zapisaną przed wysłaniem, więc jej potwierdzenie nie wygląda jak ręczna zmiana.
create function private.detect_manual_price() returns trigger
language plpgsql security definer set search_path to '' as $$
declare
  sent numeric;
  changed boolean := old.price_gross is distinct from new.price_gross;
begin
  if new.price_gross is null or (new.draft_id is null and new.amazon_url is null) then return new; end if;
  select (op.request #>> '{sellingMode,price,amount}')::numeric into sent
    from public.allegro_operations op
    where op.allegro_account_id = new.allegro_account_id and op.allegro_offer_id = new.allegro_offer_id
      and op.kind in ('create_offer', 'change_price', 'edit_offer') and op.status <> 'failed'
      and op.request #>> '{sellingMode,price,amount}' is not null
    order by op.created_at desc limit 1;

  if changed and new.price_gross = sent then
    new.price_manual_at := null;
    new.price_manual_from := null;
  elsif sent is null and new.draft_id is null and (not changed or new.price_gross = old.price_manual_from) then
    -- Stara oferta z dopisanym linkiem Amazon: jej cenę ustawiono w Allegro.
    new.price_manual_at := now();
    new.price_manual_from := null;
  elsif not changed then
    return new;
  elsif new.price_gross = old.price_manual_from or old.price_gross is null then
    new.price_manual_at := null;
    new.price_manual_from := null;
  else
    -- Kolejne zmiany bez decyzji liczymy od pierwszej ceny; po decyzji „zostaw” od ceny, którą zostawiono.
    new.price_manual_from := case when old.price_manual_kept_at is null then coalesce(old.price_manual_from, old.price_gross) else old.price_gross end;
    new.price_manual_at := now();
  end if;
  new.price_manual_kept_at := null;
  new.price_manual_kept_by := null;
  new.price_manual_kept_cost := null;
  return new;
end $$;
revoke all on function private.detect_manual_price() from public;

create trigger offers_manual_price before update of price_gross, amazon_url on public.offers
  for each row when (old.price_gross is distinct from new.price_gross or (old.amazon_url is null and new.amazon_url is not null))
  execute function private.detect_manual_price();

-- Stare oferty, które już mają link Amazon i których ceny Wystawiarka nigdy nie zmieniała.
update public.offers o set price_manual_at = now()
  where o.draft_id is null and o.amazon_url is not null and o.price_gross is not null
    and not exists (select 1 from public.allegro_operations op where op.allegro_account_id = o.allegro_account_id and op.allegro_offer_id = o.allegro_offer_id
      and op.kind in ('change_price', 'edit_offer') and op.status <> 'failed' and op.request #>> '{sellingMode,price,amount}' is not null);
