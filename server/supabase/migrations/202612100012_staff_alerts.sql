alter table public.service_requests drop constraint service_requests_status_check;
alter table public.service_requests add constraint service_requests_status_check
  check (status in ('pending','requested','acknowledged','in_progress','completed','cancelled','declined'));
drop index public.service_requests_open;
create index service_requests_open on public.service_requests(cafe_id, status, created_at)
  where status not in ('completed','cancelled','declined');

alter table public.table_sessions add column bill_alert_status text
  check (bill_alert_status in ('pending','acknowledged','declined'));
