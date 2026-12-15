-- Indeksy kluczy obcych używanych w zapytaniach (zgłoszone przez doradcę wydajności Supabase).
-- Nieużywanych indeksów nie usuwamy: statystyki są świeże (baza od 10.12), a np. offers_title_trgm_idx obsługuje wyszukiwanie ofert.
create index if not exists allegro_operations_account_kind_idx on public.allegro_operations (allegro_account_id, kind, created_at desc);
create index if not exists allegro_operations_approval_idx on public.allegro_operations (approval_id);
create index if not exists draft_delivery_account_idx on public.draft_delivery (allegro_account_id);
create index if not exists offers_draft_idx on public.offers (draft_id) where draft_id is not null;
create index if not exists offers_product_idx on public.offers (product_id) where product_id is not null;
create index if not exists offers_amazon_source_idx on public.offers (amazon_source_id) where amazon_source_id is not null;
create index if not exists drafts_created_by_idx on public.drafts (created_by);
create index if not exists drafts_updated_by_idx on public.drafts (updated_by);
create index if not exists drafts_amazon_source_idx on public.drafts (amazon_source_id) where amazon_source_id is not null;
create index if not exists approvals_account_idx on public.approvals (allegro_account_id);
create index if not exists approvals_approved_by_idx on public.approvals (approved_by);
create index if not exists ai_jobs_user_idx on public.ai_jobs (user_id);
create index if not exists ai_jobs_draft_idx on public.ai_jobs (draft_id);
create index if not exists work_events_account_idx on public.work_events (allegro_account_id);
create index if not exists work_events_user_idx on public.work_events (user_id);
create index if not exists diagnostic_events_account_idx on public.diagnostic_events (allegro_account_id);
create index if not exists draft_images_added_by_idx on public.draft_images (added_by);
create index if not exists image_reviews_reviewed_by_idx on public.image_reviews (reviewed_by);
create index if not exists amazon_sources_product_idx on public.amazon_sources (product_id);
create index if not exists amazon_sources_created_by_idx on public.amazon_sources (created_by);
create index if not exists products_created_by_idx on public.products (created_by);
create index if not exists oauth_states_account_idx on public.oauth_states (allegro_account_id);
create index if not exists oauth_states_user_idx on public.oauth_states (user_id);
create index if not exists chatgpt_oauth_states_user_idx on public.chatgpt_oauth_states (user_id);
create index if not exists allegro_connections_connected_by_idx on public.allegro_connections (connected_by);
create index if not exists seller_defaults_updated_by_idx on public.seller_defaults (updated_by);
create index if not exists pricing_settings_updated_by_idx on public.pricing_settings (updated_by);
