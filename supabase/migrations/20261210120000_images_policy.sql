-- Zdjęcia szkicu: autor wpisu przy dodaniu to bieżący użytkownik, ale kolejność, obrót i usunięcie
-- może wykonać każda osoba z dostępem do konta szkicu (nie tylko ta, która dodała zdjęcie).
drop policy images_all on public.draft_images;

create policy images_read on public.draft_images for select to authenticated
  using (exists (select 1 from public.drafts d where d.id = draft_id and private.has_account(d.allegro_account_id)));
create policy images_insert on public.draft_images for insert to authenticated
  with check (exists (select 1 from public.drafts d where d.id = draft_id and private.has_account(d.allegro_account_id))
    and added_by = (select auth.uid()));
create policy images_update on public.draft_images for update to authenticated
  using (exists (select 1 from public.drafts d where d.id = draft_id and private.has_account(d.allegro_account_id)))
  with check (exists (select 1 from public.drafts d where d.id = draft_id and private.has_account(d.allegro_account_id)));
create policy images_delete on public.draft_images for delete to authenticated
  using (exists (select 1 from public.drafts d where d.id = draft_id and private.has_account(d.allegro_account_id)));

-- Autor i szkic zdjęcia są niezmienne.
create function private.guard_image_write() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon') and (new.added_by <> old.added_by or new.draft_id <> old.draft_id) then
    raise exception 'Niedozwolona zmiana zdjęcia' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger draft_images_guard before update on public.draft_images
  for each row execute function private.guard_image_write();
