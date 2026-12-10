-- Szybka edycja oferty z rejestru (tytuł, cena, liczba sztuk): decyzja i operacja Allegro w historii.
alter table public.approvals drop constraint approvals_subject_type_check,
  add constraint approvals_subject_type_check check (subject_type in ('draft_create', 'draft_publish', 'price_change', 'offer_remove', 'offer_edit'));
alter table public.allegro_operations drop constraint allegro_operations_kind_check,
  add constraint allegro_operations_kind_check check (kind in ('create_offer', 'publish_offer', 'change_price', 'delete_offer', 'end_offer', 'edit_offer'));
-- Główne zdjęcie oferty z listy Allegro (primaryImage) do miniatury w rejestrze.
alter table public.offers add column image_url text;
