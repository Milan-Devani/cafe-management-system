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
