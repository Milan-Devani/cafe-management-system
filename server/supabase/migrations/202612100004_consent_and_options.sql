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
