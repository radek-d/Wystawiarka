-- Decyzja Tomka 2026-12-10: aplikacja 1 = Mikiseller, aplikacja 2 = Tomify; obie na produkcyjnym Allegro.
update public.allegro_accounts set code = 'tmp-swap' where app_slot = 2;
update public.allegro_accounts set code = 'mikiseller', name = 'Mikiseller', environment = 'production' where app_slot = 1;
update public.allegro_accounts set code = 'tomify', name = 'Tomify', environment = 'production' where app_slot = 2;
