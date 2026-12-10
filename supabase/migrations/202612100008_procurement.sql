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
