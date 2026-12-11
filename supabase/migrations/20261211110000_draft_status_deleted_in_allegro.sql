-- Szkic, którego oferty nie ma już w Allegro (synchronizacja albo ręczne sprawdzenie przy usuwaniu).
alter type public.draft_status add value if not exists 'DELETED_IN_ALLEGRO';
