-- Cafe Management Software: one-time Supabase SQL Editor setup.
-- Run the entire file in a fresh project. All schema changes are in one transaction.
-- Generated from the twelve files in migrations/ in timestamp order.
-- After a successful run, sync the CLI migration history before any future CLI push:
-- supabase migration repair 202612100001 202612100002 202612100003 202612100004 202612100005 202612100006 202612100007 202612100008 202612100009 202612100010 202612100011 202612100012 --status applied --remote

begin;

do $cafe_setup$
begin
  if to_regclass('public.cafes') is not null then
    raise exception 'The cafe schema already exists. Run this setup only on a fresh project.';
  end if;
end
$cafe_setup$;

-- Migration: 202612100001_operations.sql
create table public.cafes (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]+$'),
  name text not null check (btrim(name) <> ''),
  description text not null default '',
  currency text not null default 'INR' check (currency ~ '^[A-Z]{3}$'),
  timezone text not null default 'Asia/Kolkata',
  tax_bps integer not null default 0 check (tax_bps between 0 and 10000),
  logo_url text,
  created_at timestamptz not null default now()
);

create table public.branches (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  name text not null,
  address text not null default '',
  created_at timestamptz not null default now(),
  unique (cafe_id, id),
  unique (cafe_id, name)
);

create table public.cafe_settings (
  cafe_id uuid primary key references public.cafes(id),
  settings jsonb not null default '{}' check (jsonb_typeof(settings) = 'object'),
  updated_at timestamptz not null default now()
);

create table public.cafe_memberships (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  user_id uuid,
  email text not null check (email = lower(btrim(email))),
  name text not null,
  role text not null check (role in ('owner','manager','kitchen','waiter','cashier','accountant','inventory','delivery')),
  active boolean not null default true,
  password_hash text,
  created_at timestamptz not null default now(),
  unique (cafe_id, id),
  unique (cafe_id, user_id),
  unique (cafe_id, email)
);
create index cafe_memberships_by_user on public.cafe_memberships(user_id) where active;

create table public.staff_sessions (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  staff_id uuid not null,
  token_hash text not null unique,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  foreign key (cafe_id, staff_id) references public.cafe_memberships(cafe_id, id)
);
create index staff_sessions_expiry on public.staff_sessions(expires_at);

create table public.cafe_tables (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  branch_id uuid,
  number text not null,
  name text not null,
  zone text not null default 'Main floor',
  seats integer not null default 2 check (seats between 1 and 100),
  status text not null default 'available' check (status in ('available','occupied','cleaning','reserved','archived')),
  created_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (cafe_id, id),
  unique (cafe_id, number),
  foreign key (cafe_id, branch_id) references public.branches(cafe_id, id)
);

create table public.table_qr_codes (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  table_id uuid not null,
  token text not null unique check (length(token) between 16 and 200),
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (cafe_id, table_id) references public.cafe_tables(cafe_id, id)
);
create unique index one_live_qr_per_table on public.table_qr_codes(cafe_id, table_id) where revoked_at is null;

create table public.table_sessions (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  table_id uuid not null,
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  bill_requested_at timestamptz,
  status text not null default 'active' check (status in ('active','closed')),
  guests integer not null default 1 check (guests between 1 and 100),
  check ((status = 'closed') = (closed_at is not null)),
  unique (cafe_id, id),
  unique (cafe_id, id, table_id),
  foreign key (cafe_id, table_id) references public.cafe_tables(cafe_id, id)
);
create unique index one_active_session_per_table on public.table_sessions(cafe_id, table_id) where status = 'active';

create table public.menu_categories (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  name text not null,
  sort_order integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (cafe_id, id)
);
create unique index menu_category_names on public.menu_categories(cafe_id, lower(name)) where active;

create table public.menu_items (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  category_id uuid,
  name text not null,
  description text not null default '',
  price integer not null check (price >= 0),
  image_url text,
  dietary text[] not null default '{}',
  allergens text[] not null default '{}',
  prep_minutes integer not null default 10 check (prep_minutes between 0 and 240),
  featured boolean not null default false,
  available boolean not null default true,
  variants jsonb not null default '[]' check (jsonb_typeof(variants) = 'array'),
  addons jsonb not null default '[]' check (jsonb_typeof(addons) = 'array'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  unique (cafe_id, id),
  foreign key (cafe_id, category_id) references public.menu_categories(cafe_id, id)
);
create index menu_items_by_category on public.menu_items(cafe_id, category_id, name) where archived_at is null;

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  name text not null,
  phone text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  email text,
  marketing_consent boolean not null default false,
  marketing_consent_at timestamptz,
  points integer not null default 0 check (points >= 0),
  visits integer not null default 0 check (visits >= 0),
  last_visit_at timestamptz,
  created_at timestamptz not null default now(),
  unique (cafe_id, id),
  unique (cafe_id, phone)
);
create index customers_inactivity on public.customers(cafe_id, last_visit_at) where marketing_consent;

create table public.customer_consents (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  customer_id uuid not null,
  channel text not null,
  granted boolean not null,
  source text not null default 'checkout',
  created_at timestamptz not null default now(),
  foreign key (cafe_id, customer_id) references public.customers(cafe_id, id)
);

create table public.customer_sessions (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  customer_id uuid not null,
  table_session_id uuid not null,
  token_hash text not null unique,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  foreign key (cafe_id, customer_id) references public.customers(cafe_id, id),
  foreign key (cafe_id, table_session_id) references public.table_sessions(cafe_id, id)
);
create index customer_sessions_expiry on public.customer_sessions(expires_at);

create table public.otp_challenges (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  table_session_id uuid not null,
  name text not null,
  phone text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  email text,
  marketing_consent boolean not null default false,
  code_hash text,
  provider_ref text,
  attempts integer not null default 0 check (attempts >= 0),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (cafe_id, table_session_id) references public.table_sessions(cafe_id, id)
);
create index otp_challenges_by_phone on public.otp_challenges(cafe_id, phone, created_at desc);

create table public.customer_visits (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  table_session_id uuid not null,
  customer_id uuid not null,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (cafe_id, table_session_id, customer_id),
  foreign key (cafe_id, customer_id) references public.customers(cafe_id, id),
  foreign key (cafe_id, table_session_id) references public.table_sessions(cafe_id, id)
);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  table_id uuid,
  table_session_id uuid,
  customer_id uuid,
  number text not null,
  source text not null default 'dine_in' check (source in ('dine_in','takeaway','delivery','pos','zomato','swiggy')),
  status text not null default 'new' check (status in ('new','accepted','preparing','ready','served','completed','cancelled','rejected')),
  subtotal integer not null default 0 check (subtotal >= 0),
  tax integer not null default 0 check (tax >= 0),
  discount integer not null default 0 check (discount >= 0),
  total integer not null default 0 check (total >= 0),
  notes text not null default '',
  rejection_reason text,
  priority boolean not null default false,
  estimate_minutes integer check (estimate_minutes between 0 and 240),
  idempotency_key text not null default gen_random_uuid()::text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (total = subtotal + tax - discount),
  check (table_session_id is null or table_id is not null),
  unique (cafe_id, id),
  unique (cafe_id, number),
  unique (cafe_id, idempotency_key),
  foreign key (cafe_id, table_id) references public.cafe_tables(cafe_id, id),
  foreign key (cafe_id, table_session_id, table_id) references public.table_sessions(cafe_id, id, table_id),
  foreign key (cafe_id, customer_id) references public.customers(cafe_id, id)
);
create index orders_chronological on public.orders(cafe_id, created_at desc);
create index orders_session on public.orders(cafe_id, table_session_id, created_at);
create index orders_kitchen on public.orders(cafe_id, status, priority desc, created_at) where status in ('new','accepted','preparing','ready','served');

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  order_id uuid not null,
  menu_item_id uuid,
  name text not null,
  quantity integer not null check (quantity between 1 and 999),
  unit_price integer not null check (unit_price >= 0),
  customizations jsonb not null default '{}',
  notes text not null default '',
  completed boolean not null default false,
  created_at timestamptz not null default now(),
  unique (cafe_id, id),
  foreign key (cafe_id, order_id) references public.orders(cafe_id, id),
  foreign key (cafe_id, menu_item_id) references public.menu_items(cafe_id, id)
);
create index order_items_ticket on public.order_items(cafe_id, order_id, created_at);

create table public.order_status_history (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  order_id uuid not null,
  status text not null,
  created_at timestamptz not null default now(),
  foreign key (cafe_id, order_id) references public.orders(cafe_id, id)
);
create index order_status_history_ticket on public.order_status_history(cafe_id, order_id, created_at);

create table public.service_request_types (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  name text not null,
  icon text not null default 'bell',
  sort_order integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (cafe_id, id),
  unique (cafe_id, name)
);

create table public.service_requests (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  table_session_id uuid not null,
  table_id uuid not null,
  customer_id uuid,
  type_id uuid,
  type text not null,
  notes text not null default '',
  status text not null default 'pending' check (status in ('pending','acknowledged','completed','cancelled')),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  foreign key (cafe_id, table_session_id, table_id) references public.table_sessions(cafe_id, id, table_id),
  foreign key (cafe_id, customer_id) references public.customers(cafe_id, id),
  foreign key (cafe_id, type_id) references public.service_request_types(cafe_id, id)
);
create index service_requests_open on public.service_requests(cafe_id, status, created_at) where status in ('pending','acknowledged');

create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  table_session_id uuid,
  number text not null,
  subtotal integer not null check (subtotal >= 0),
  tax integer not null default 0 check (tax >= 0),
  discount integer not null default 0 check (discount >= 0),
  total integer not null check (total >= 0),
  status text not null default 'unpaid' check (status in ('unpaid','pending','partial','paid','void','refunded')),
  created_at timestamptz not null default now(),
  check (total = subtotal + tax - discount),
  unique (cafe_id, id),
  unique (cafe_id, id, table_session_id),
  unique (cafe_id, table_session_id),
  unique (cafe_id, number),
  foreign key (cafe_id, table_session_id) references public.table_sessions(cafe_id, id)
);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  table_session_id uuid,
  invoice_id uuid,
  amount integer not null check (amount >= 0),
  method text not null check (btrim(method) <> ''),
  status text not null default 'pending' check (status in ('pending','completed','failed','refunded','partially_refunded')),
  reference text,
  idempotency_key text not null default gen_random_uuid()::text,
  created_at timestamptz not null default now(),
  unique (cafe_id, id),
  unique (cafe_id, idempotency_key),
  foreign key (cafe_id, invoice_id) references public.invoices(cafe_id, id),
  foreign key (cafe_id, table_session_id) references public.table_sessions(cafe_id, id),
  foreign key (cafe_id, invoice_id, table_session_id) references public.invoices(cafe_id, id, table_session_id)
);
create unique index unique_payment_reference on public.payments(cafe_id, reference) where reference is not null and reference <> '';
create index payments_chronological on public.payments(cafe_id, created_at desc);

create table public.loyalty_transactions (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  customer_id uuid not null,
  table_session_id uuid,
  points integer not null check (points <> 0),
  reason text not null,
  idempotency_key text not null default gen_random_uuid()::text,
  created_at timestamptz not null default now(),
  unique (cafe_id, idempotency_key),
  foreign key (cafe_id, customer_id) references public.customers(cafe_id, id),
  foreign key (cafe_id, table_session_id) references public.table_sessions(cafe_id, id)
);
create index loyalty_transactions_by_customer on public.loyalty_transactions(cafe_id, customer_id, created_at desc);

create table public.inventory_items (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  name text not null,
  unit text not null,
  stock numeric(14,3) not null default 0 check (stock >= 0),
  minimum_stock numeric(14,3) not null default 0 check (minimum_stock >= 0),
  unit_cost integer not null default 0 check (unit_cost >= 0),
  created_at timestamptz not null default now(),
  unique (cafe_id, id),
  unique (cafe_id, name)
);

create table public.recipes (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  menu_item_id uuid not null,
  inventory_item_id uuid not null,
  quantity numeric(14,3) not null check (quantity > 0),
  created_at timestamptz not null default now(),
  unique (cafe_id, menu_item_id, inventory_item_id),
  foreign key (cafe_id, menu_item_id) references public.menu_items(cafe_id, id),
  foreign key (cafe_id, inventory_item_id) references public.inventory_items(cafe_id, id)
);

create table public.inventory_transactions (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  inventory_item_id uuid not null,
  order_id uuid,
  quantity numeric(14,3) not null check (quantity <> 0),
  reason text not null,
  created_at timestamptz not null default now(),
  unique (cafe_id, inventory_item_id, order_id, reason),
  foreign key (cafe_id, inventory_item_id) references public.inventory_items(cafe_id, id),
  foreign key (cafe_id, order_id) references public.orders(cafe_id, id)
);
create index inventory_transactions_item on public.inventory_transactions(cafe_id, inventory_item_id, created_at desc);

create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  category text not null,
  description text not null,
  amount integer not null check (amount > 0),
  spent_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index expenses_chronological on public.expenses(cafe_id, spent_at desc);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  title text not null,
  message text not null default '',
  type text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index notifications_chronological on public.notifications(cafe_id, created_at desc);

create table public.outbox_events (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  topic text not null check (topic ~ '^[a-z][a-z_.-]+$'),
  entity_id uuid,
  table_session_id uuid,
  created_at timestamptz not null default now(),
  published_at timestamptz,
  foreign key (cafe_id, table_session_id) references public.table_sessions(cafe_id, id)
);
create index outbox_events_chronological on public.outbox_events(cafe_id, created_at desc);
create index outbox_events_pending on public.outbox_events(created_at) where published_at is null;

create function public.capture_order_status()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' or old.status is distinct from new.status then
    insert into public.order_status_history(cafe_id, order_id, status)
    values(new.cafe_id, new.id, new.status);
  end if;
  return new;
end
$$;
revoke all on function public.capture_order_status() from public;

create trigger capture_order_status
after insert or update of status on public.orders
for each row execute function public.capture_order_status();

create function public.consume_order_inventory(p_cafe_id uuid, p_order_id uuid)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  recipe record;
  changed integer := 0;
begin
  perform 1 from public.orders where cafe_id = p_cafe_id and id = p_order_id for update;
  if not found then
    raise exception 'ORDER_NOT_FOUND';
  end if;

  for recipe in
    select r.inventory_item_id, sum(r.quantity * oi.quantity) as required
    from public.order_items oi
    join public.recipes r on r.cafe_id = oi.cafe_id and r.menu_item_id = oi.menu_item_id
    where oi.cafe_id = p_cafe_id and oi.order_id = p_order_id
    group by r.inventory_item_id
    order by r.inventory_item_id
  loop
    insert into public.inventory_transactions(cafe_id, inventory_item_id, order_id, quantity, reason)
    values (p_cafe_id, recipe.inventory_item_id, p_order_id, -recipe.required, 'consumption')
    on conflict (cafe_id, inventory_item_id, order_id, reason) do nothing;
    if found then
      update public.inventory_items set stock = stock - recipe.required
      where cafe_id = p_cafe_id and id = recipe.inventory_item_id and stock >= recipe.required;
      if not found then
        raise exception 'INSUFFICIENT_STOCK';
      end if;
      changed := changed + 1;
    end if;
  end loop;
  return changed;
end
$$;
revoke all on function public.consume_order_inventory(uuid, uuid) from public;

-- Migration: 202612100002_management.sql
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

-- Migration: 202612100003_access.sql
-- Tables are accessed through tenant-scoped server queries. The browser can
-- subscribe to change notices without exposing authentication or customer rows.
do $$
declare
  relation_name text;
  app_tables text[] := array[
    'cafes', 'branches', 'cafe_settings', 'cafe_memberships', 'staff_sessions',
    'cafe_tables', 'table_qr_codes', 'table_sessions', 'menu_categories',
    'menu_items', 'customers', 'customer_consents', 'customer_sessions',
    'otp_challenges', 'customer_visits', 'orders', 'order_items',
    'order_status_history', 'service_request_types', 'service_requests',
    'invoices', 'payments', 'loyalty_transactions', 'inventory_items',
    'recipes', 'inventory_transactions', 'expenses', 'notifications',
    'outbox_events', 'complimentary_rules', 'reward_redemptions', 'feedback',
    'reservations', 'waitlist', 'campaigns', 'campaign_recipients',
    'integration_settings', 'integration_webhook_events', 'audit_logs',
    'suppliers', 'purchase_orders', 'purchase_order_items', 'deliveries',
    'refunds', 'coupons', 'coupon_redemptions'
  ];
begin
  foreach relation_name in array app_tables loop
    execute format('alter table public.%I enable row level security', relation_name);
    execute format('revoke all on table public.%I from public', relation_name);
    if exists (select 1 from pg_roles where rolname = 'anon') then
      execute format('revoke all on table public.%I from anon', relation_name);
    end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then
      execute format('revoke all on table public.%I from authenticated', relation_name);
    end if;
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant select, insert, update, delete on table public.%I to service_role', relation_name);
    end if;
  end loop;
end
$$;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function public.consume_order_inventory(uuid, uuid) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke execute on function public.consume_order_inventory(uuid, uuid) from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.consume_order_inventory(uuid, uuid) to service_role;
  end if;

  -- PGlite does not include Supabase Auth or Storage schemas.
  if to_regprocedure('auth.uid()') is not null
    and exists (select 1 from pg_roles where rolname = 'authenticated') then
    if to_regclass('auth.users') is not null then
      alter table public.cafe_memberships add constraint cafe_memberships_auth_user
      foreign key (user_id) references auth.users(id) on delete set null;
    end if;

    create schema if not exists cafe_private;
    revoke all on schema cafe_private from public;
    grant usage on schema cafe_private to authenticated;

    execute $policy_function$
      create function cafe_private.has_cafe_role(cafe text, required_roles text[] default null)
      returns boolean
      language sql stable security definer
      set search_path = ''
      as $body$
        select exists (
          select 1
          from public.cafe_memberships m
          where m.user_id = (select auth.uid()) and m.active
            and m.cafe_id = case when cafe ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then cafe::uuid end
            and (required_roles is null or m.role = any(required_roles))
        );
      $body$
    $policy_function$;
    revoke all on function cafe_private.has_cafe_role(text, text[]) from public;
    grant execute on function cafe_private.has_cafe_role(text, text[]) to authenticated;

    grant select on public.outbox_events to authenticated;
    create policy staff_change_notifications on public.outbox_events
      for select to authenticated using (cafe_private.has_cafe_role(cafe_id::text));

    if to_regclass('storage.objects') is not null and to_regclass('storage.buckets') is not null then
      insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
      values ('menu-images', 'menu-images', false, 5242880, array['image/jpeg','image/png','image/webp','image/avif']),
             ('cafe-documents', 'cafe-documents', false, 10485760, array['application/pdf','text/csv','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
      on conflict (id) do nothing;

      create policy staff_read_menu_images on storage.objects
        for select to authenticated using (
          bucket_id = 'menu-images' and cafe_private.has_cafe_role(split_part(name, '/', 1))
        );
      create policy staff_manage_menu_images on storage.objects
        for all to authenticated using (
          bucket_id = 'menu-images'
          and cafe_private.has_cafe_role(split_part(name, '/', 1), array['owner','manager'])
        ) with check (
          bucket_id = 'menu-images'
          and cafe_private.has_cafe_role(split_part(name, '/', 1), array['owner','manager'])
        );
      create policy finance_read_documents on storage.objects
        for select to authenticated using (
          bucket_id = 'cafe-documents'
          and cafe_private.has_cafe_role(split_part(name, '/', 1), array['owner','manager','cashier','accountant'])
        );
      create policy managers_manage_documents on storage.objects
        for all to authenticated using (
          bucket_id = 'cafe-documents'
          and cafe_private.has_cafe_role(split_part(name, '/', 1), array['owner','manager'])
        ) with check (
          bucket_id = 'cafe-documents'
          and cafe_private.has_cafe_role(split_part(name, '/', 1), array['owner','manager'])
        );
    end if;
  end if;
end
$$;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'outbox_events'
    ) then
    alter publication supabase_realtime add table public.outbox_events;
  end if;
end
$$;

-- Migration: 202612100004_consent_and_options.sql
alter table public.cafe_memberships drop constraint cafe_memberships_role_check;
alter table public.cafe_memberships add constraint cafe_memberships_role_check
check (role in ('owner','manager','kitchen','chef','waiter','cashier','accountant','inventory','delivery','marketing'));

alter table public.service_requests drop constraint service_requests_status_check;
alter table public.service_requests add constraint service_requests_status_check
check (status in ('pending','requested','acknowledged','in_progress','completed','cancelled'));
drop index public.service_requests_open;
create index service_requests_open on public.service_requests(cafe_id, status, created_at)
where status not in ('completed','cancelled');

create function public.record_customer_consent()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (tg_op = 'INSERT' and new.marketing_consent)
    or (tg_op = 'UPDATE' and old.marketing_consent is distinct from new.marketing_consent) then
    insert into public.customer_consents(cafe_id, customer_id, channel, granted, source)
    values (new.cafe_id, new.id, 'whatsapp', new.marketing_consent, 'customer_preference');
    update public.customers
    set marketing_consent_at = case when new.marketing_consent then now() end
    where cafe_id = new.cafe_id and id = new.id;
  end if;
  return new;
end
$$;
revoke all on function public.record_customer_consent() from public;

create trigger record_customer_consent
after insert or update of marketing_consent on public.customers
for each row execute function public.record_customer_consent();

-- A variant or add-on may add a portion or replace a base ingredient.
-- Conditional adjustments cover combined choices such as a large oat latte.
create table public.menu_option_recipe_adjustments (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  menu_item_id uuid not null,
  inventory_item_id uuid not null,
  option_id text not null check (option_id <> ''),
  requires_option_id text not null default '',
  excludes_option_id text not null default '',
  quantity_delta numeric(14,3) not null check (quantity_delta <> 0),
  unique (cafe_id, menu_item_id, inventory_item_id, option_id, requires_option_id, excludes_option_id),
  foreign key (cafe_id, menu_item_id) references public.menu_items(cafe_id, id),
  foreign key (cafe_id, inventory_item_id) references public.inventory_items(cafe_id, id)
);
alter table public.menu_option_recipe_adjustments enable row level security;
revoke all on table public.menu_option_recipe_adjustments from public;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on table public.menu_option_recipe_adjustments from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on table public.menu_option_recipe_adjustments from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select, insert, update, delete on table public.menu_option_recipe_adjustments to service_role;
  end if;
end
$$;

create or replace function public.consume_order_inventory(p_cafe_id uuid, p_order_id uuid)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  recipe record;
  changed integer := 0;
begin
  perform 1 from public.orders where cafe_id = p_cafe_id and id = p_order_id for no key update;
  if not found then
    raise exception 'ORDER_NOT_FOUND';
  end if;

  for recipe in
    with order_lines as (
      select oi.*,
        array_remove(array[oi.customizations -> 'variant' ->> 'id'], null)
          || array(select item ->> 'id'
                   from jsonb_array_elements(
                     case when jsonb_typeof(oi.customizations -> 'addons') = 'array'
                          then oi.customizations -> 'addons' else '[]'::jsonb end
                   ) item) as options
      from public.order_items oi
      where oi.cafe_id = p_cafe_id and oi.order_id = p_order_id
    ),
    portions as (
      select l.id as line_id, r.inventory_item_id, r.quantity * l.quantity as required
      from order_lines l
      join public.recipes r on r.cafe_id = l.cafe_id and r.menu_item_id = l.menu_item_id
      union all
      select l.id, a.inventory_item_id, a.quantity_delta * l.quantity
      from order_lines l
      join public.menu_option_recipe_adjustments a
        on a.cafe_id = l.cafe_id and a.menu_item_id = l.menu_item_id
        and a.option_id = any(l.options)
        and (a.requires_option_id = '' or a.requires_option_id = any(l.options))
        and (a.excludes_option_id = '' or not a.excludes_option_id = any(l.options))
    ),
    line_totals as (
      select line_id, inventory_item_id, sum(required) as required
      from portions group by line_id, inventory_item_id
    )
    select inventory_item_id, sum(required) as required, bool_or(required < 0) as invalid
    from line_totals
    group by inventory_item_id
    order by inventory_item_id
  loop
    if recipe.invalid then
      raise exception 'INVALID_OPTION_RECIPE';
    end if;
    if recipe.required = 0 then
      continue;
    end if;
    insert into public.inventory_transactions(cafe_id, inventory_item_id, order_id, quantity, reason)
    values (p_cafe_id, recipe.inventory_item_id, p_order_id, -recipe.required, 'consumption')
    on conflict (cafe_id, inventory_item_id, order_id, reason) do nothing;
    if found then
      update public.inventory_items set stock = stock - recipe.required
      where cafe_id = p_cafe_id and id = recipe.inventory_item_id and stock >= recipe.required;
      if not found then
        raise exception 'INSUFFICIENT_STOCK';
      end if;
      changed := changed + 1;
    end if;
  end loop;
  return changed;
end
$$;

-- Migration: 202612100005_request_default.sql
alter table public.service_requests alter column status set default 'requested';

-- Migration: 202612100006_online_payments.sql
create table public.payment_intents (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  table_session_id uuid not null,
  customer_id uuid not null,
  provider text not null check (provider in ('razorpay','cashfree')),
  amount integer not null check (amount > 0),
  currency text not null,
  status text not null default 'creating' check (status in ('creating','open','paid','expired','cancelled','failed')),
  provider_id text,
  provider_order_id text,
  checkout_url text,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (provider,provider_id),
  foreign key (cafe_id,table_session_id) references public.table_sessions(cafe_id,id),
  foreign key (cafe_id,customer_id) references public.customers(cafe_id,id)
);
create unique index payment_intent_active_session on public.payment_intents(cafe_id,table_session_id)
  where status in ('creating','open');
alter table public.payment_intents enable row level security;
revoke all on public.payment_intents from public;

create table public.payment_refunds (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  payment_id uuid not null,
  amount integer not null check (amount > 0),
  reason text not null,
  idempotency_key text not null,
  status text not null check (status in ('pending','completed','failed')),
  provider_reference text,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (cafe_id, idempotency_key),
  foreign key (cafe_id,payment_id) references public.payments(cafe_id,id)
);
create index payment_refunds_by_payment on public.payment_refunds(cafe_id,payment_id);
alter table public.payment_refunds enable row level security;
revoke all on public.payment_refunds from public;

-- Migration: 202612100007_fulfillment.sql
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

-- Migration: 202612100008_procurement.sql
alter table public.inventory_items add column maximum_stock numeric(14,3) check(maximum_stock>=minimum_stock);
alter table public.inventory_transactions add column unit_cost integer check(unit_cost>=0);
alter table public.inventory_transactions add column memo text not null default '';

alter table public.suppliers add column notes text not null default '';
alter table public.suppliers add column active boolean not null default true;
alter table public.purchase_orders drop constraint purchase_orders_status_check;
alter table public.purchase_orders add constraint purchase_orders_status_check
  check(status in ('draft','ordered','partial','received','cancelled'));
alter table public.purchase_orders add column placed_at timestamptz;
alter table public.purchase_orders add column expected_date date;
alter table public.purchase_orders add column notes text not null default '';
update public.purchase_orders set expected_date=expected_at::date where expected_at is not null;

alter table public.purchase_order_items rename to purchase_lines;
alter table public.purchase_lines rename column purchase_order_id to purchase_id;
alter table public.purchase_lines rename column cost to unit_cost;
alter table public.purchase_lines add column received numeric(14,3) not null default 0 check(received>=0 and received<=quantity);
update public.purchase_lines l set received=l.quantity from public.purchase_orders p
  where (l.cafe_id,l.purchase_id)=(p.cafe_id,p.id) and p.status='received';
create table public.inventory_receipts (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  purchase_id uuid not null,
  idempotency_key text not null,
  created_at timestamptz not null default now(),
  unique(cafe_id,id),
  unique(cafe_id,idempotency_key),
  foreign key(cafe_id,purchase_id) references public.purchase_orders(cafe_id,id)
);
create table public.inventory_batches (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  inventory_item_id uuid not null,
  receipt_id uuid not null,
  lot text not null,
  initial_quantity numeric(14,3) not null check(initial_quantity>0),
  remaining numeric(14,3) not null check(remaining>=0 and remaining<=initial_quantity),
  expires_on date,
  created_at timestamptz not null default now(),
  unique(cafe_id,id),
  foreign key(cafe_id,inventory_item_id) references public.inventory_items(cafe_id,id),
  foreign key(cafe_id,receipt_id) references public.inventory_receipts(cafe_id,id)
);
create index inventory_batch_selection on public.inventory_batches(cafe_id,inventory_item_id,expires_on,created_at) where remaining>0;
alter table public.suppliers enable row level security;
alter table public.purchase_orders enable row level security;
alter table public.purchase_lines enable row level security;
alter table public.inventory_receipts enable row level security;
alter table public.inventory_batches enable row level security;
revoke all on public.suppliers,public.purchase_orders,public.purchase_lines,public.inventory_receipts,public.inventory_batches from public;

create schema if not exists cafe_private;
revoke all on schema cafe_private from public;

create function cafe_private.allocate_batch_decrease() returns trigger
language plpgsql set search_path='' as $$
declare
  target text := nullif(current_setting('cafe.inventory_batch',true),'');
  left_to_consume numeric := old.stock-new.stock;
  part record;
  used numeric;
begin
  for part in select id,remaining from public.inventory_batches
    where cafe_id=old.cafe_id and inventory_item_id=old.id and remaining>0
      and (target is null or id::text=target)
    order by expires_on nulls last, created_at, id for update
  loop
    used := least(part.remaining,left_to_consume);
    update public.inventory_batches set remaining=remaining-used where cafe_id=old.cafe_id and id=part.id;
    left_to_consume := left_to_consume-used;
    exit when left_to_consume<=0;
  end loop;
  if target is not null and left_to_consume>0 then
    raise exception 'INSUFFICIENT_STOCK';
  end if;
  return new;
end;
$$;
create trigger inventory_stock_decrease before update of stock on public.inventory_items
for each row when (old.stock>new.stock) execute function cafe_private.allocate_batch_decrease();

create function cafe_private.capture_inventory_cost() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.unit_cost is null then
    select unit_cost into new.unit_cost from public.inventory_items where cafe_id=new.cafe_id and id=new.inventory_item_id;
  end if;
  return new;
end;
$$;
create trigger inventory_movement_cost before insert on public.inventory_transactions
for each row execute function cafe_private.capture_inventory_cost();

-- Migration: 202612100009_partner_order_references.sql
alter table public.table_sessions add column external_key text;
create unique index unique_external_session on public.table_sessions(cafe_id,external_key) where external_key is not null;

-- Migration: 202612100010_cash_and_income.sql
create table public.manual_income (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  category text not null,
  description text not null,
  amount integer not null check(amount>0),
  method text not null check(method in ('cash','upi','card','bank_transfer')),
  earned_at date not null,
  created_at timestamptz not null default now(),
  unique(cafe_id,id)
);
create index manual_income_date on public.manual_income(cafe_id,earned_at);

create table public.cash_closes (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  staff_id uuid not null,
  service_date date not null,
  opening_float integer not null check(opening_float>=0),
  received_cash integer not null check(received_cash>=0),
  refunded_cash integer not null check(refunded_cash>=0),
  other_cash_income integer not null check(other_cash_income>=0),
  cash_paid_out integer not null check(cash_paid_out>=0),
  counted_cash integer not null check(counted_cash>=0),
  expected_cash integer generated always as
    (opening_float+received_cash+other_cash_income-refunded_cash-cash_paid_out) stored,
  difference integer generated always as
    (counted_cash-opening_float-received_cash-other_cash_income+refunded_cash+cash_paid_out) stored,
  notes text not null default '',
  created_at timestamptz not null default now(),
  unique(cafe_id,service_date),
  foreign key(cafe_id,staff_id) references public.cafe_memberships(cafe_id,id)
);
alter table public.manual_income enable row level security;
alter table public.cash_closes enable row level security;
revoke all on public.manual_income,public.cash_closes from public;

-- Migration: 202612100011_whatsapp.sql
-- Optional Baileys messages. Existing WhatsApp Cloud API campaigns remain unchanged.
alter table public.campaigns add column if not exists baileys_message text;

create table public.whatsapp_receipts (
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes(id),
  invoice_id uuid not null,
  customer_id uuid not null,
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed')),
  provider_ref text,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (cafe_id, invoice_id, customer_id),
  foreign key (cafe_id, invoice_id) references public.invoices(cafe_id, id),
  foreign key (cafe_id, customer_id) references public.customers(cafe_id, id)
);
create index whatsapp_receipts_pending on public.whatsapp_receipts(cafe_id, created_at) where status='pending';
create index whatsapp_payment_events on public.outbox_events(created_at) where topic='payment.completed';
alter table public.whatsapp_receipts enable row level security;
revoke all on table public.whatsapp_receipts from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on table public.whatsapp_receipts from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on table public.whatsapp_receipts from authenticated;
  end if;
end
$$;

-- Migration: 202612100012_staff_alerts.sql
alter table public.service_requests drop constraint service_requests_status_check;
alter table public.service_requests add constraint service_requests_status_check
  check (status in ('pending','requested','acknowledged','in_progress','completed','cancelled','declined'));
drop index public.service_requests_open;
create index service_requests_open on public.service_requests(cafe_id, status, created_at)
  where status not in ('completed','cancelled','declined');

alter table public.table_sessions add column bill_alert_status text
  check (bill_alert_status in ('pending','acknowledged','declined'));


commit;
select 'Cafe schema installed successfully' as status;
