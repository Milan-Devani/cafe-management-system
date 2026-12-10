create table public.complimentary_rules (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  name text not null,
  menu_item_id uuid not null,
  min_visits integer not null default 1 check (min_visits >= 0),
  min_spend integer not null default 0 check (min_spend >= 0),
  enabled boolean not null default true,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  unique (cafe_id, id),
  foreign key (cafe_id, menu_item_id) references public.menu_items(cafe_id, id)
);

create table public.reward_redemptions (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  rule_id uuid not null,
  customer_id uuid not null,
  order_id uuid not null,
  created_at timestamptz not null default now(),
  unique (cafe_id, rule_id, customer_id),
  foreign key (cafe_id, rule_id) references public.complimentary_rules(cafe_id, id),
  foreign key (cafe_id, customer_id) references public.customers(cafe_id, id),
  foreign key (cafe_id, order_id) references public.orders(cafe_id, id)
);

create table public.feedback (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  customer_id uuid not null,
  table_session_id uuid not null,
  rating integer not null check (rating between 1 and 5),
  comment text not null default '',
  created_at timestamptz not null default now(),
  unique (cafe_id, customer_id, table_session_id),
  foreign key (cafe_id, customer_id) references public.customers(cafe_id, id),
  foreign key (cafe_id, table_session_id) references public.table_sessions(cafe_id, id)
);

create table public.reservations (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  table_id uuid,
  name text not null,
  phone text,
  guests integer not null check (guests between 1 and 100),
  starts_at timestamptz not null,
  status text not null default 'confirmed' check (status in ('pending','confirmed','seated','completed','cancelled','no_show')),
  notes text not null default '',
  created_at timestamptz not null default now(),
  foreign key (cafe_id, table_id) references public.cafe_tables(cafe_id, id)
);
create index reservations_schedule on public.reservations(cafe_id, starts_at);

create table public.waitlist (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  name text not null,
  phone text,
  guests integer not null check (guests between 1 and 100),
  status text not null default 'waiting' check (status in ('waiting','notified','seated','cancelled','no_show')),
  notes text not null default '',
  created_at timestamptz not null default now()
);

create table public.campaigns (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  name text not null,
  template_name text not null,
  template_language text not null default 'en',
  status text not null default 'draft' check (status in ('draft','active','enabled','paused','archived')),
  inactivity_days integer not null default 30 check (inactivity_days between 1 and 730),
  settings jsonb not null default '{}' check (jsonb_typeof(settings) = 'object'),
  created_at timestamptz not null default now(),
  unique (cafe_id, id)
);

create table public.campaign_recipients (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  campaign_id uuid not null,
  customer_id uuid not null,
  cycle_key text not null,
  status text not null default 'pending' check (status in ('pending','queued','sending','retry','sent','delivered','failed','skipped','cancelled')),
  attempts integer not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz not null default now(),
  provider_ref text,
  last_error text,
  created_at timestamptz not null default now(),
  delivered_at timestamptz,
  unique (cafe_id, campaign_id, customer_id, cycle_key),
  foreign key (cafe_id, campaign_id) references public.campaigns(cafe_id, id),
  foreign key (cafe_id, customer_id) references public.customers(cafe_id, id)
);
create index campaign_recipients_queued on public.campaign_recipients(cafe_id, next_attempt_at)
where status in ('pending','queued','retry');

create table public.integration_settings (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  provider text not null,
  settings jsonb not null default '{}' check (jsonb_typeof(settings) = 'object'),
  enabled boolean not null default false,
  updated_at timestamptz not null default now(),
  unique (cafe_id, provider)
);

create table public.integration_webhook_events (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  provider text not null,
  event_id text not null,
  received_at timestamptz not null default now(),
  unique (cafe_id, provider, event_id)
);

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  staff_id uuid,
  action text not null,
  entity_id uuid,
  details jsonb not null default '{}',
  created_at timestamptz not null default now(),
  foreign key (cafe_id, staff_id) references public.cafe_memberships(cafe_id, id)
);
create index audit_logs_chronological on public.audit_logs(cafe_id, created_at desc);

create table public.suppliers (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  name text not null,
  email text,
  phone text,
  created_at timestamptz not null default now(),
  unique (cafe_id, id)
);

create table public.purchase_orders (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  supplier_id uuid not null,
  number text not null,
  status text not null default 'draft' check (status in ('draft','ordered','received','cancelled')),
  expected_at timestamptz,
  received_at timestamptz,
  created_at timestamptz not null default now(),
  unique (cafe_id, id),
  unique (cafe_id, number),
  foreign key (cafe_id, supplier_id) references public.suppliers(cafe_id, id)
);

create table public.purchase_order_items (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  purchase_order_id uuid not null,
  inventory_item_id uuid not null,
  quantity numeric(14,3) not null check (quantity > 0),
  cost integer not null check (cost >= 0),
  created_at timestamptz not null default now(),
  foreign key (cafe_id, purchase_order_id) references public.purchase_orders(cafe_id, id),
  foreign key (cafe_id, inventory_item_id) references public.inventory_items(cafe_id, id)
);

create table public.deliveries (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  order_id uuid not null,
  assignee_id uuid,
  recipient_address text not null,
  status text not null default 'unassigned' check (status in ('unassigned','assigned','picked_up','out_for_delivery','delivered','failed','cancelled')),
  created_at timestamptz not null default now(),
  unique (cafe_id, order_id),
  foreign key (cafe_id, order_id) references public.orders(cafe_id, id),
  foreign key (cafe_id, assignee_id) references public.cafe_memberships(cafe_id, id)
);

create table public.refunds (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  payment_id uuid not null,
  amount integer not null check (amount > 0),
  reason text not null,
  status text not null default 'pending' check (status in ('pending','completed','failed')),
  idempotency_key text not null,
  created_at timestamptz not null default now(),
  unique (cafe_id, idempotency_key),
  foreign key (cafe_id, payment_id) references public.payments(cafe_id, id)
);

create table public.coupons (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  code text not null check (btrim(code) <> ''),
  kind text not null check (kind in ('fixed','percentage')),
  value integer not null check (value > 0),
  active boolean not null default true,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  unique (cafe_id, id),
  check (kind <> 'percentage' or value <= 10000)
);
create unique index coupons_codes on public.coupons(cafe_id, upper(code));

create table public.coupon_redemptions (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  coupon_id uuid not null,
  order_id uuid not null,
  customer_id uuid not null,
  created_at timestamptz not null default now(),
  unique (cafe_id, coupon_id, customer_id),
  unique (cafe_id, order_id),
  foreign key (cafe_id, coupon_id) references public.coupons(cafe_id, id),
  foreign key (cafe_id, order_id) references public.orders(cafe_id, id),
  foreign key (cafe_id, customer_id) references public.customers(cafe_id, id)
);
