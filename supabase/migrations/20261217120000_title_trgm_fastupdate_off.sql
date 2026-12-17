-- Indeks trigramów tytułów ofert bez „listy oczekujących” GIN. Synchronizacja z Allegro ciągle aktualizuje wiersze offers,
-- a każde wyszukiwanie (podpowiedź kategorii z podobnych ofert) przeglądało całą tę listę: 8,9 s zamiast 0,2 s
-- i przekroczony limit 8 s także dla innych zapytań. Bez fastupdate każdy wpis trafia od razu do właściwego indeksu.
alter index public.offers_title_trgm_idx set (fastupdate = off);
select gin_clean_pending_list('public.offers_title_trgm_idx'::regclass);
