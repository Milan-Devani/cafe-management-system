alter table public.table_sessions add column external_key text;
create unique index unique_external_session on public.table_sessions(cafe_id,external_key) where external_key is not null;
