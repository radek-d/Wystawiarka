-- Termin dostawy z amazon.pl dla szkicu i jego oferty (decyzja Tomka 11.12.2026).
-- Osobna tabela, żeby odświeżanie terminu nie zmieniało szkicu (updated_at szkicu wyznacza zakres akceptacji).
create table public.draft_delivery (
  draft_id uuid primary key references public.drafts (id) on delete cascade,
  allegro_account_id uuid not null references public.allegro_accounts (id) on delete cascade,
  delivery_date date,                -- null = brak terminu (np. niedostępny)
  delivery_text text,
  read_at timestamptz,               -- ostatni udany odczyt karty
  checked_at timestamptz,            -- ostatnia próba (także nieudana)
  error text,
  handling_time text,                -- czas wysyłki wyliczony z terminu (PT24H…)
  applied_handling_time text,        -- czas wysyłki ostatnio potwierdzony w Allegro
  applied_at timestamptz
);
create index draft_delivery_checked_idx on public.draft_delivery (checked_at nulls first);

alter table public.draft_delivery enable row level security;
create policy draft_delivery_read on public.draft_delivery for select to authenticated
  using (private.has_account(allegro_account_id));

-- Historia automatycznej zmiany czasu wysyłki w Allegro.
alter table public.allegro_operations drop constraint allegro_operations_kind_check,
  add constraint allegro_operations_kind_check check (kind in ('create_offer', 'publish_offer', 'change_price', 'delete_offer', 'end_offer', 'edit_offer', 'set_handling_time'));
