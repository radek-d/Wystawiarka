-- Test macierzy uprawnień (RLS + funkcje akceptacji). Uruchamiany w transakcji wycofywanej na końcu:
-- nie zostawia użytkowników ani danych. Wynik: tabela _results (test, ok, detail).
begin;
create temp table _results (test text, ok boolean, detail text) on commit drop;
grant all on _results to authenticated;

-- Użytkownicy testowi: manager, admin, pracownica z dostępem tylko do Tomify.
insert into auth.users (id, email, aud, role) values
  ('00000000-0000-0000-0000-0000000000a1', 'manager@example.test', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000000a2', 'admin@example.test', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000000a3', 'karolina@example.test', 'authenticated', 'authenticated'),
  ('00000000-0000-0000-0000-0000000000a4', 'obcy@example.test', 'authenticated', 'authenticated');
insert into public.team_memberships values
  ('00000000-0000-0000-0000-0000000000a1', 'manager'),
  ('00000000-0000-0000-0000-0000000000a2', 'admin'),
  ('00000000-0000-0000-0000-0000000000a3', 'employee');
insert into public.account_access
  select u, a.id from public.allegro_accounts a,
    unnest(array['00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-0000000000a2']::uuid[]) u;
insert into public.account_access select '00000000-0000-0000-0000-0000000000a3', id from public.allegro_accounts where code = 'tomify';

create function pg_temp.login(uid text) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.logout() returns void language sql as $$ select set_config('role', 'postgres', true) $$;

select set_config('test.movimento', (select id::text from public.allegro_accounts where code = 'mikiseller'), true);
-- 1. Pracownica widzi tylko Tomify.
select pg_temp.login('00000000-0000-0000-0000-0000000000a3');
insert into _results select 'employee_sees_one_account', count(*) = 1, count(*)::text from public.allegro_accounts;
-- 2. Pracownica nie może zmienić roli.
do $$ declare n int; begin
  update public.team_memberships set role = 'admin' where user_id = '00000000-0000-0000-0000-0000000000a3';
  get diagnostics n = row_count;
  insert into _results values ('employee_cannot_change_role', n = 0, n || ' rows');
end $$;
-- 3. Pracownica nie może utworzyć szkicu na Movimento.
do $$ begin
  insert into public.drafts (allegro_account_id) values (current_setting('test.movimento')::uuid);
  insert into _results values ('employee_no_draft_other_account', false, 'insert passed');
exception when others then insert into _results values ('employee_no_draft_other_account', true, sqlerrm);
end $$;
-- 4. Pracownica tworzy szkic na Tomify, ale nie może ustawić APPROVED ani numeru oferty.
insert into public.drafts (id, allegro_account_id, title, status)
  select '00000000-0000-0000-0000-0000000000d1', id, 'TEST', 'DRAFT' from public.allegro_accounts where code = 'tomify';
insert into _results values ('employee_creates_draft', true, 'ok');
do $$ begin
  update public.drafts set status = 'APPROVED' where id = '00000000-0000-0000-0000-0000000000d1';
  insert into _results values ('employee_cannot_self_approve', false, 'update passed');
exception when others then insert into _results values ('employee_cannot_self_approve', true, sqlerrm);
end $$;
-- 4b. Niebezpieczny amazon_url (javascript:) jest odrzucany przez CHECK.
do $$ begin
  update public.drafts set amazon_url = 'javascript:alert(1)' where id = '00000000-0000-0000-0000-0000000000d1';
  insert into _results values ('draft_rejects_javascript_amazon_url', false, 'updated');
exception when others then insert into _results values ('draft_rejects_javascript_amazon_url', true, sqlerrm);
end $$;
-- 5. Pracownica nie usuwa cudzego szkicu (usuwa tylko własne bez oferty w Allegro).
select pg_temp.login('00000000-0000-0000-0000-0000000000a1');
insert into public.drafts (id, allegro_account_id, title, status)
  select '00000000-0000-0000-0000-0000000000d2', id, 'CUDZY', 'DRAFT' from public.allegro_accounts where code = 'tomify';
select pg_temp.login('00000000-0000-0000-0000-0000000000a3');
do $$ declare n int; begin
  delete from public.drafts where id = '00000000-0000-0000-0000-0000000000d2';
  get diagnostics n = row_count;
  insert into _results values ('employee_cannot_delete_others_draft', n = 0, n || ' rows');
end $$;
-- 6. Akceptacja bez przeglądu zdjęć jest odrzucana.
update public.drafts set status = 'PENDING_APPROVAL', content = '{}', category_id = '1', category_confirmed = true,
  calculation = '{"input":{"saleGross":99.99,"purchaseGross":10,"categoryId":"1"}}', purchase_gross = 10, price_gross = 99.99 where id = '00000000-0000-0000-0000-0000000000d1';
do $$ declare u timestamptz; begin
  select updated_at into u from public.drafts where id = '00000000-0000-0000-0000-0000000000d1';
  perform public.approve_draft('00000000-0000-0000-0000-0000000000d1', u, 99.99);
  insert into _results values ('approve_requires_image_review', false, 'approved');
exception when others then insert into _results values ('approve_requires_image_review', sqlerrm like '%przegl%', sqlerrm);
end $$;
-- 7. Zdjęcie + przegląd, potem zmiana zestawu unieważnia przegląd.
-- 6b. Ścieżka pliku spoza konta i szkicu oraz traversal '..' są odrzucane.
do $$ begin
  insert into public.draft_images (draft_id, position, storage_path, source)
    values ('00000000-0000-0000-0000-0000000000d1', 0, current_setting('test.movimento') || '/inny/1.jpg', 'upload');
  insert into _results values ('image_path_other_account_rejected', false, 'inserted');
exception when others then insert into _results values ('image_path_other_account_rejected', true, sqlerrm);
end $$;
do $$ begin
  insert into public.draft_images (draft_id, position, storage_path, source)
    select '00000000-0000-0000-0000-0000000000d1', 0, allegro_account_id || '/' || id || '/../1.jpg', 'upload'
    from public.drafts where id = '00000000-0000-0000-0000-0000000000d1';
  insert into _results values ('image_path_traversal_rejected', false, 'inserted');
exception when others then insert into _results values ('image_path_traversal_rejected', true, sqlerrm);
end $$;
insert into public.draft_images (draft_id, position, storage_path, source)
  select '00000000-0000-0000-0000-0000000000d1', 0, allegro_account_id || '/' || id || '/1.jpg', 'upload' from public.drafts where id = '00000000-0000-0000-0000-0000000000d1';
-- 6c. Potwierdzenie przeglądu nieaktualnej wersji zestawu jest odrzucane.
do $$ begin
  perform public.confirm_image_review('00000000-0000-0000-0000-0000000000d1', -1);
  insert into _results values ('review_rejects_stale_version', false, 'confirmed');
exception when others then insert into _results values ('review_rejects_stale_version', sqlerrm like 'STALE%', sqlerrm);
end $$;
select public.confirm_image_review('00000000-0000-0000-0000-0000000000d1', (select image_set_version from public.drafts where id = '00000000-0000-0000-0000-0000000000d1'));
insert into _results select 'review_valid_after_confirm', private.image_review_valid('00000000-0000-0000-0000-0000000000d1'), '';
insert into public.draft_images (draft_id, position, storage_path, source)
  select '00000000-0000-0000-0000-0000000000d1', 1, allegro_account_id || '/' || id || '/2.jpg', 'upload' from public.drafts where id = '00000000-0000-0000-0000-0000000000d1';
insert into _results select 'image_change_invalidates_review', not private.image_review_valid('00000000-0000-0000-0000-0000000000d1'), '';
-- 7b. Inna osoba z dostępem do konta może zmienić kolejność zdjęć, ale nie autora zdjęcia.
select pg_temp.login('00000000-0000-0000-0000-0000000000a1');
do $$ declare n int; begin
  update public.draft_images set position = position + 10 where draft_id = '00000000-0000-0000-0000-0000000000d1';
  get diagnostics n = row_count;
  insert into _results values ('colleague_can_reorder_images', n = 2, n || ' rows');
end $$;
do $$ begin
  update public.draft_images set added_by = '00000000-0000-0000-0000-0000000000a1' where draft_id = '00000000-0000-0000-0000-0000000000d1';
  insert into _results values ('image_author_immutable', false, 'updated');
exception when others then insert into _results values ('image_author_immutable', true, sqlerrm);
end $$;
-- 7c. Obcy nie zmienia zdjęć szkicu.
select pg_temp.login('00000000-0000-0000-0000-0000000000a4');
do $$ declare n int; begin
  update public.draft_images set position = 0 where draft_id = '00000000-0000-0000-0000-0000000000d1';
  get diagnostics n = row_count;
  insert into _results values ('outsider_cannot_touch_images', n = 0, n || ' rows');
end $$;
select pg_temp.login('00000000-0000-0000-0000-0000000000a3');
select public.confirm_image_review('00000000-0000-0000-0000-0000000000d1', (select image_set_version from public.drafts where id = '00000000-0000-0000-0000-0000000000d1'));
-- 7d. Kalkulacja niezgodna z ceną szkicu blokuje akceptację.
update public.drafts set calculation = '{"input":{"saleGross":9.99,"purchaseGross":10,"categoryId":"1"}}' where id = '00000000-0000-0000-0000-0000000000d1';
do $$ declare u timestamptz; begin
  select updated_at into u from public.drafts where id = '00000000-0000-0000-0000-0000000000d1';
  perform public.approve_draft('00000000-0000-0000-0000-0000000000d1', u, 99.99);
  insert into _results values ('approve_rejects_foreign_calculation', false, 'approved');
exception when others then insert into _results values ('approve_rejects_foreign_calculation', sqlerrm like 'Kalkulacja%', sqlerrm);
end $$;
update public.drafts set calculation = '{"input":{"saleGross":99.99,"purchaseGross":10,"categoryId":"1"}}' where id = '00000000-0000-0000-0000-0000000000d1';
-- 8. Nieaktualne dane (inna cena) są odrzucane.
do $$ declare u timestamptz; begin
  select updated_at into u from public.drafts where id = '00000000-0000-0000-0000-0000000000d1';
  perform public.approve_draft('00000000-0000-0000-0000-0000000000d1', u, 89.99);
  insert into _results values ('approve_rejects_stale_price', false, 'approved');
exception when others then insert into _results values ('approve_rejects_stale_price', sqlerrm like 'STALE%', sqlerrm);
end $$;
-- 9. Nieaktualny znacznik wersji jest odrzucany.
do $$ begin
  perform public.approve_draft('00000000-0000-0000-0000-0000000000d1', now() - interval '1 day', 99.99);
  insert into _results values ('approve_rejects_stale_version', false, 'approved');
exception when others then insert into _results values ('approve_rejects_stale_version', sqlerrm like 'STALE%', sqlerrm);
end $$;
-- 10. Poprawna akceptacja przez pracownicę.
do $$ declare u timestamptz; a uuid; begin
  select updated_at into u from public.drafts where id = '00000000-0000-0000-0000-0000000000d1';
  a := public.approve_draft('00000000-0000-0000-0000-0000000000d1', u, 99.99);
  insert into _results values ('employee_approves_complete_draft', a is not null, a::text);
end $$;
-- 11. Po akceptacji edycja zablokowana.
do $$ begin
  update public.drafts set title = 'ZMIANA' where id = '00000000-0000-0000-0000-0000000000d1';
  insert into _results values ('approved_draft_locked', false, 'updated');
exception when others then insert into _results values ('approved_draft_locked', true, sqlerrm);
end $$;
-- 12. Pracownica nie czyta tokenów Allegro.
do $$ begin
  perform public.get_allegro_tokens((select id from public.allegro_accounts limit 1));
  insert into _results values ('employee_no_tokens', false, 'read');
exception when others then insert into _results values ('employee_no_tokens', true, sqlerrm);
end $$;

-- 13. Obcy (bez członkostwa) nie widzi nic.
select pg_temp.login('00000000-0000-0000-0000-0000000000a4');
insert into _results select 'outsider_sees_no_accounts', count(*) = 0, count(*)::text from public.allegro_accounts;
insert into _results select 'outsider_sees_no_drafts', count(*) = 0, count(*)::text from public.drafts;

-- 14. Manager i admin: identyczny zakres (oba konta, zmiana ról, usuwanie szkicu).
select pg_temp.login('00000000-0000-0000-0000-0000000000a1');
insert into _results select 'manager_sees_both', count(*) = 2, count(*)::text from public.allegro_accounts;
select pg_temp.login('00000000-0000-0000-0000-0000000000a2');
insert into _results select 'admin_sees_both', count(*) = 2, count(*)::text from public.allegro_accounts;
do $$ declare n int; begin
  update public.team_memberships set role = 'employee' where user_id = '00000000-0000-0000-0000-0000000000a3';
  get diagnostics n = row_count;
  insert into _results values ('admin_can_change_role', n = 1, n || ' rows');
end $$;
-- 15. Nie można usunąć ostatniej osoby z pełnym dostępem (manager/admin) ani zmienić profiles.email.
do $$ begin
  delete from public.team_memberships where role in ('manager', 'admin');
  insert into _results values ('cannot_delete_last_full_access_member', false, 'deleted');
exception when others then insert into _results values ('cannot_delete_last_full_access_member', sqlstate = '42501', sqlerrm);
end $$;
do $$ begin
  update public.profiles set email = 'spoofed@example.test' where id = '00000000-0000-0000-0000-0000000000a2';
  insert into _results values ('profile_email_immutable_for_client', false, 'updated');
exception when others then insert into _results values ('profile_email_immutable_for_client', sqlstate = '42501', sqlerrm);
end $$;

select pg_temp.logout();
-- Wyjątek na końcu wycofuje całą transakcję i niesie wyniki.
do $$ begin raise exception 'RESULTS %', (select json_agg(r order by r.test) from _results r); end $$;
