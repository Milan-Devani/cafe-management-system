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
