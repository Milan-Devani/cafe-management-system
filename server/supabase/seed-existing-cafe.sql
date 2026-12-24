-- Sample data for an existing Supabase cafe. Run in the Supabase SQL Editor
-- after sql-editor-setup.sql and create-first-owner.sql.
-- Change target_slug if your cafe uses a different slug. This does not create users.
-- Prices and amounts are stored in minor currency units (for INR, paise).

begin;

do $cafe_seed$
declare
  target_slug text := 'my-cafe';
  cafe uuid;
  branch uuid;
  tax_rate integer;
  category uuid;
  table_id_value uuid;
  session_id uuid;
  order_id uuid;
  invoice_id uuid;
  product record;
  day_number integer;
  order_number integer;
  subtotal_amount integer;
  tax_amount integer;
  ordered_at timestamptz;
  first_table_created boolean := false;
begin
  select c.id, c.tax_bps into cafe, tax_rate
  from public.cafes c where c.slug = target_slug;

  if cafe is null then
    raise exception 'Cafe slug % was not found. Create the owner cafe first or change target_slug.', target_slug;
  end if;

  if not exists (select 1 from public.cafe_memberships m where m.cafe_id = cafe and m.role = 'owner' and m.active) then
    raise exception 'Cafe % has no active owner membership.', target_slug;
  end if;

  select id into branch from public.branches where cafe_id = cafe order by created_at limit 1;
  if branch is null then
    insert into public.branches(cafe_id, name) values (cafe, 'Main outlet') returning id into branch;
  end if;

  insert into public.menu_categories(cafe_id, name, sort_order)
  select cafe, seed.name, seed.sort_order
  from (values ('Coffee', 10), ('Cold Drinks', 20), ('Breakfast', 30),
               ('Mains', 40), ('Bakery', 50)) as seed(name, sort_order)
  where not exists (
    select 1 from public.menu_categories existing
    where existing.cafe_id = cafe and lower(existing.name) = lower(seed.name) and existing.active
  );

  for product in
    select * from (values
      ('Coffee', 'House Espresso', 'Double espresso with chocolate notes.', 14000, '/menu/espresso.webp', 5, false),
      ('Coffee', 'House Cappuccino', 'Espresso with steamed milk.', 22000, '/menu/cappuccino.webp', 6, true),
      ('Cold Drinks', 'Cold Coffee', 'Chilled coffee with milk and ice.', 24500, '/menu/cold-coffee.webp', 7, true),
      ('Cold Drinks', 'Lemon Cooler', 'Lemon, mint and sparkling water.', 18000, '/menu/lemon-cooler.webp', 5, false),
      ('Breakfast', 'Avocado Toast', 'Avocado on toasted sourdough.', 32000, '/menu/avocado-toast.webp', 12, true),
      ('Mains', 'Margherita Pizza', 'Tomato, mozzarella and basil.', 42000, '/menu/pizza.webp', 18, true),
      ('Mains', 'Basil Pesto Pasta', 'Pasta with basil pesto and parmesan.', 38500, '/menu/pasta.webp', 15, false),
      ('Bakery', 'Butter Croissant', 'Fresh flaky pastry.', 16500, '/menu/croissant.webp', 4, false),
      ('Bakery', 'Chocolate Brownie', 'Warm chocolate brownie.', 19500, '/menu/brownie.webp', 5, true)
    ) as p(category_name, item_name, description, price, image_url, prep_minutes, featured)
  loop
    select id into category from public.menu_categories
    where cafe_id = cafe and lower(name) = lower(product.category_name) and active
    order by created_at limit 1;
    if not exists (
      select 1 from public.menu_items
      where cafe_id = cafe and lower(name) = lower(product.item_name) and archived_at is null
    ) then
      insert into public.menu_items(cafe_id, category_id, name, description, price, image_url, prep_minutes, featured)
      values (cafe, category, product.item_name, product.description, product.price, product.image_url,
              product.prep_minutes, product.featured);
    end if;
  end loop;

  insert into public.inventory_items(cafe_id, name, unit, stock, minimum_stock, unit_cost) values
    (cafe, 'Coffee beans', 'g', 8000, 2000, 80),
    (cafe, 'Whole milk', 'ml', 12000, 3000, 6),
    (cafe, 'Sourdough', 'g', 8000, 2000, 24),
    (cafe, 'Mozzarella', 'g', 3500, 1000, 44),
    (cafe, 'Avocado', 'g', 3500, 1000, 38),
    (cafe, 'Dark chocolate', 'g', 3000, 700, 42)
  on conflict (cafe_id, name) do nothing;

  insert into public.recipes(cafe_id, menu_item_id, inventory_item_id, quantity)
  select cafe, m.id, i.id, r.quantity
  from (values
    ('House Espresso', 'Coffee beans', 18),
    ('House Cappuccino', 'Coffee beans', 18),
    ('House Cappuccino', 'Whole milk', 160),
    ('Cold Coffee', 'Coffee beans', 21),
    ('Cold Coffee', 'Whole milk', 200),
    ('Margherita Pizza', 'Sourdough', 240),
    ('Margherita Pizza', 'Mozzarella', 90),
    ('Avocado Toast', 'Avocado', 100),
    ('Chocolate Brownie', 'Dark chocolate', 35)
  ) as r(menu_name, inventory_name, quantity)
  join public.menu_items m on m.cafe_id = cafe and m.name = r.menu_name
  join public.inventory_items i on i.cafe_id = cafe and i.name = r.inventory_name
  on conflict (cafe_id, menu_item_id, inventory_item_id) do nothing;

  for day_number in 1..8 loop
    insert into public.cafe_tables(cafe_id, branch_id, number, name, zone, seats)
    values (cafe, branch, 'T' || lpad(day_number::text, 2, '0'),
            'Table ' || lpad(day_number::text, 2, '0'),
            case when day_number <= 6 then 'Main floor' else 'Patio' end,
            case when day_number % 3 = 0 then 6 else 4 end)
    on conflict (cafe_id, number) do nothing returning id into table_id_value;
    if day_number = 1 and table_id_value is not null then first_table_created := true; end if;
    if table_id_value is null then
      select id into table_id_value from public.cafe_tables
      where cafe_id = cafe and number = 'T' || lpad(day_number::text, 2, '0');
    end if;
    if not exists (
      select 1 from public.table_qr_codes qr
      where qr.cafe_id = cafe and qr.table_id = table_id_value and qr.revoked_at is null
    ) then
      insert into public.table_qr_codes(cafe_id, table_id, token)
      values (cafe, table_id_value, replace(gen_random_uuid()::text, '-', ''));
    end if;
  end loop;

  insert into public.service_request_types(cafe_id, name, icon, sort_order) values
    (cafe, 'Call waiter', 'bell', 10),
    (cafe, 'Water', 'glass-water', 20),
    (cafe, 'Tissues', 'hand', 30),
    (cafe, 'Cutlery', 'utensils', 40),
    (cafe, 'Request bill', 'receipt', 50)
  on conflict (cafe_id, name) do nothing;

  if not exists (select 1 from public.suppliers where cafe_id = cafe and name = 'Sample Coffee Supplier') then
    insert into public.suppliers(cafe_id, name, email)
    values (cafe, 'Sample Coffee Supplier', 'supplier@example.com');
  end if;

  -- Three paid sample orders per day for the last seven days.
  for day_number in 0..6 loop
    for order_number in 1..3 loop
      if exists (select 1 from public.orders
                 where cafe_id = cafe and number = 'SAMPLE-' || day_number || '-' || order_number) then
        continue;
      end if;
      select id, name, price into product
      from public.menu_items where cafe_id = cafe and archived_at is null
      order by name offset ((day_number * 3 + order_number - 1) % 9) limit 1;
      ordered_at := now() - make_interval(days => day_number, hours => order_number + 1);
      subtotal_amount := product.price * (1 + order_number % 2);
      tax_amount := round(subtotal_amount * tax_rate / 10000.0);
      insert into public.orders(cafe_id, number, source, status, subtotal, tax, total, created_at, updated_at)
      values (cafe, 'SAMPLE-' || day_number || '-' || order_number, 'pos', 'completed',
              subtotal_amount, tax_amount, subtotal_amount + tax_amount, ordered_at, ordered_at)
      returning id into order_id;
      insert into public.order_items(cafe_id, order_id, menu_item_id, name, quantity, unit_price, completed, created_at)
      values (cafe, order_id, product.id, product.name, 1 + order_number % 2, product.price, true, ordered_at);
      insert into public.invoices(cafe_id, number, subtotal, tax, total, status, created_at)
      values (cafe, 'SAMPLE-' || day_number || '-' || order_number,
              subtotal_amount, tax_amount, subtotal_amount + tax_amount, 'paid', ordered_at)
      on conflict (cafe_id, number) do nothing returning id into invoice_id;
      if invoice_id is not null then
        insert into public.payments(cafe_id, invoice_id, amount, method, status, created_at)
        values (cafe, invoice_id, subtotal_amount + tax_amount,
                case when order_number % 2 = 0 then 'card' else 'cash' end, 'completed', ordered_at);
      end if;
    end loop;
  end loop;

  -- Make a live sample ticket only when this run created Table 01.
  if first_table_created and not exists (
    select 1 from public.orders where cafe_id = cafe and number = 'SAMPLE-LIVE-1'
  ) then
    select id into table_id_value from public.cafe_tables where cafe_id = cafe and number = 'T01';
    update public.cafe_tables set status = 'occupied' where id = table_id_value;
    insert into public.table_sessions(cafe_id, table_id, guests)
    values (cafe, table_id_value, 2) returning id into session_id;
    select id, name, price into product from public.menu_items
    where cafe_id = cafe and name = 'House Cappuccino' and archived_at is null
    order by created_at limit 1;
    subtotal_amount := product.price * 2;
    tax_amount := round(subtotal_amount * tax_rate / 10000.0);
    insert into public.orders(cafe_id, table_id, table_session_id, number, status, subtotal, tax, total)
    values (cafe, table_id_value, session_id, 'SAMPLE-LIVE-1', 'new',
            subtotal_amount, tax_amount, subtotal_amount + tax_amount)
    returning id into order_id;
    insert into public.order_items(cafe_id, order_id, menu_item_id, name, quantity, unit_price)
    values (cafe, order_id, product.id, product.name, 2, product.price);
  end if;
end
$cafe_seed$;

commit;

select 'Sample data added' as status,
       (select count(*) from public.menu_items where cafe_id = c.id) as menu_items,
       (select count(*) from public.cafe_tables where cafe_id = c.id) as tables,
       (select count(*) from public.orders where cafe_id = c.id) as orders
from public.cafes c where c.slug = 'my-cafe';
