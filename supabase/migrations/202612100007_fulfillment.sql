alter table public.payment_intents add column if not exists provider_order_id text;
alter table public.table_sessions alter column table_id drop not null;
alter table public.table_sessions add column channel text not null default 'dine_in';
alter table public.table_sessions add constraint table_sessions_channel_scope check (
  (channel = 'dine_in' and table_id is not null)
  or (channel in ('takeaway','delivery','zomato','swiggy') and table_id is null)
);

alter table public.orders drop constraint orders_check1;
alter table public.orders add constraint orders_session_channel check (
  table_session_id is null or table_id is not null or source in ('delivery','takeaway','zomato','swiggy')
);
alter table public.orders add foreign key (cafe_id,table_session_id) references public.table_sessions(cafe_id,id);
alter table public.orders add column fulfillment_fee integer not null default 0 check (fulfillment_fee>=0);

create table public.delivery_zones (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  name text not null,
  postal_prefix text not null check (postal_prefix ~ '^[A-Z0-9]{2,10}$'),
  fee integer not null check(fee>=0),
  minimum_order integer not null check(minimum_order>=0),
  active boolean not null default true,
  unique(cafe_id,id),
  unique(cafe_id,postal_prefix)
);

create table public.fulfillments (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  table_session_id uuid not null,
  channel text not null check (channel in ('takeaway','delivery','zomato','swiggy')),
  status text not null default 'queued' check(status in ('queued','out_for_delivery','delivered','collected','failed','cancelled')),
  delivery_zone_id uuid,
  customer_address text,
  postal_code text,
  pickup_at timestamptz,
  driver_id uuid,
  status_reason text,
  completed_at timestamptz,
  updated_at timestamptz not null default now(),
  unique(cafe_id,table_session_id),
  foreign key(cafe_id,table_session_id) references public.table_sessions(cafe_id,id),
  foreign key(cafe_id,delivery_zone_id) references public.delivery_zones(cafe_id,id),
  foreign key(cafe_id,driver_id) references public.cafe_memberships(cafe_id,id),
  check (channel <> 'delivery' or (delivery_zone_id is not null and customer_address is not null and postal_code is not null))
);
create index fulfillment_driver ON public.fulfillments(cafe_id,driver_id,status);
alter table public.fulfillments enable row level security;
alter table public.delivery_zones enable row level security;
revoke all on public.fulfillments, public.delivery_zones from public;
