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
