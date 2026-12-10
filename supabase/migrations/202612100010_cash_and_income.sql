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
