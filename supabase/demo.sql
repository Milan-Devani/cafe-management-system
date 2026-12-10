-- Local development fixtures. The hosted database adapter never loads this file.
do $$
declare
  cafe uuid := '11111111-1111-4111-8111-111111111111';
  branch uuid := gen_random_uuid();
  category uuid;
  product record;
  table_ids uuid[] := '{}';
  session_ids uuid[] := '{}';
  customer_ids uuid[] := '{}';
  table_id_value uuid;
  session_id_value uuid;
  customer_id_value uuid;
  order_id_value uuid;
  invoice_id_value uuid;
  request_type uuid;
  guest_name text;
  table_status text;
  fixture_quantity integer;
  fixture_subtotal integer;
  fixture_tax integer;
  fixture_time timestamptz;
  service_start timestamptz := date_trunc('day', now(), 'Asia/Kolkata');
  ticket_number integer := 100;
begin
  insert into public.cafes(id, slug, name, description, tax_bps)
  values (cafe, 'ember-oak', 'Ember & Oak',
          'Coffee, good food and a seat at the table.', 500);
  insert into public.branches(id, cafe_id, name)
  values (branch, cafe, 'Main outlet');
  insert into public.cafe_settings(cafe_id, settings) values (
    cafe,
    '{"emailRequired":false,"loyaltyEnabled":true,"pointsPerHundred":10,"pointValue":100,"inventoryDeductionStage":"preparing","heroImage":"/menu/cafe.webp","inactivityDays":30,"reactivationEnabled":false,"partialPayments":true,"taxRegistrationNumber":""}'
  );
  insert into public.cafe_memberships(cafe_id, email, name, role, password_hash)
  values
    (cafe, 'owner@emberoak.demo', 'Avery Morgan', 'owner',
      '877f6a758d2217647c846d0eb0e36d39:00f6e57337f1bfbb31687374b19325ae32eceb711f51b263d3c57f8ad780a26a90f8141ed4508509e0e08a275bc2a6878b8e302970c704ed0284085a7a0a1284'),
    (cafe, 'kitchen@emberoak.demo', 'Jamie Rao', 'kitchen',
      '8d5a845e1f5393ff3af156700f0c3f41:a8c035186eb8d2a36ca731a7ab2a424687cbb450da452a06b3cb366144f961c66775f9c0e55ced5fd7e0cc2f00caa70a375641325aef07762c65b03922ac8505');

  insert into public.menu_categories(cafe_id, name, sort_order) values
    (cafe, 'Coffee', 10), (cafe, 'Cold Drinks', 20), (cafe, 'Breakfast', 30),
    (cafe, 'Mains', 40), (cafe, 'Bakery', 50);

  for product in
    select * from (values
      ('Coffee', 'House Espresso', 'A short double shot of our house blend with cocoa and toasted almond notes.', 14000, '/menu/espresso.webp', array['Plant-based'], array[]::text[], 5, false),
      ('Coffee', 'House Cappuccino', 'Double espresso with silky steamed milk and a dusting of cocoa.', 22000, '/menu/cappuccino.webp', array['Vegetarian'], array['Milk'], 6, true),
      ('Cold Drinks', 'Cold Coffee', 'Slow-brewed coffee shaken with milk and served over ice.', 24500, '/menu/cold-coffee.webp', array['Vegetarian'], array['Milk'], 7, true),
      ('Cold Drinks', 'Lemon Cooler', 'Fresh lemon, sparkling water and a sprig of garden mint.', 18000, '/menu/lemon-cooler.webp', array['Plant-based'], array[]::text[], 5, false),
      ('Breakfast', 'Avocado Toast', 'Smashed avocado on sourdough with lemon, herbs and chilli flakes.', 32000, '/menu/avocado-toast.webp', array['Plant-based'], array['Wheat'], 12, true),
      ('Mains', 'Margherita Pizza', 'Stone-baked sourdough with tomato, mozzarella and fresh basil.', 42000, '/menu/pizza.webp', array['Vegetarian'], array['Milk','Wheat'], 18, true),
      ('Mains', 'Basil Pesto Pasta', 'Penne tossed with basil pesto, cherry tomatoes and parmesan.', 38500, '/menu/pasta.webp', array['Vegetarian'], array['Milk','Wheat','Tree nuts'], 15, false),
      ('Bakery', 'Butter Croissant', 'Flaky laminated pastry baked until golden.', 16500, '/menu/croissant.webp', array['Vegetarian'], array['Milk','Wheat','Egg'], 4, false),
      ('Bakery', 'Chocolate Brownie', 'Warm dark-chocolate brownie with a soft center.', 19500, '/menu/brownie.webp', array['Vegetarian'], array['Milk','Wheat','Egg'], 5, true)
    ) as data(category_name, name, description, amount, image, dietary, allergens, prep_minutes, featured)
  loop
    select id into category from public.menu_categories where cafe_id = cafe and name = product.category_name;
    insert into public.menu_items(cafe_id, category_id, name, description, price, image_url, dietary, allergens, prep_minutes, featured, variants, addons)
    values (cafe, category, product.name, product.description, product.amount, product.image, product.dietary, product.allergens,
      product.prep_minutes, product.featured,
      case when product.name in ('House Cappuccino','Cold Coffee') then
        '[{"id":"regular","name":"Regular","label":"Regular","price":0},{"id":"large","name":"Large","label":"Large","price":4500}]'::jsonb else '[]'::jsonb end,
      case when product.name in ('House Cappuccino','Cold Coffee') then
        '[{"id":"oat-milk","name":"Oat milk","label":"Oat milk","price":3500},{"id":"extra-shot","name":"Extra espresso shot","label":"Extra espresso shot","price":4500}]'::jsonb
      when product.name = 'Margherita Pizza' then
        '[{"id":"extra-cheese","name":"Extra cheese","label":"Extra cheese","price":6500}]'::jsonb else '[]'::jsonb end);
  end loop;

  insert into public.inventory_items(cafe_id, name, unit, stock, minimum_stock, unit_cost)
  values (cafe, 'House espresso beans', 'g', 8200, 2000, 80),
         (cafe, 'Whole milk', 'ml', 12400, 5000, 6),
         (cafe, 'Oat milk', 'ml', 2250, 3000, 16),
         (cafe, 'Sourdough dough', 'g', 8400, 2500, 24),
         (cafe, 'Buffalo mozzarella', 'g', 1400, 1800, 44),
         (cafe, 'Avocado', 'g', 3200, 2000, 38),
         (cafe, 'Dark chocolate', 'g', 4200, 800, 42);
  insert into public.recipes(cafe_id, menu_item_id, inventory_item_id, quantity)
  select cafe, m.id, i.id, item.quantity
  from (values
    ('House Espresso','House espresso beans',18), ('House Cappuccino','House espresso beans',18),
    ('House Cappuccino','Whole milk',160), ('Cold Coffee','House espresso beans',21),
    ('Cold Coffee','Whole milk',200), ('Margherita Pizza','Sourdough dough',240),
    ('Margherita Pizza','Buffalo mozzarella',90), ('Avocado Toast','Avocado',100),
    ('Chocolate Brownie','Dark chocolate',35)
  ) as item(menu_name, inventory_name, quantity)
  join public.menu_items m on m.cafe_id = cafe and m.name = item.menu_name
  join public.inventory_items i on i.cafe_id = cafe and i.name = item.inventory_name;

  insert into public.menu_option_recipe_adjustments(
    cafe_id, menu_item_id, inventory_item_id, option_id, requires_option_id, excludes_option_id, quantity_delta
  )
  select cafe, m.id, i.id, opt.option_id, opt.requires, opt.excludes, opt.quantity_delta
  from (values
    ('House Cappuccino','Whole milk','oat-milk','','',-160),
    ('House Cappuccino','Oat milk','oat-milk','','',160),
    ('House Cappuccino','Oat milk','large','oat-milk','',50),
    ('House Cappuccino','Whole milk','large','','oat-milk',50),
    ('House Cappuccino','House espresso beans','extra-shot','','',18),
    ('Cold Coffee','Whole milk','oat-milk','','',-200),
    ('Cold Coffee','Oat milk','oat-milk','','',200),
    ('Cold Coffee','Oat milk','large','oat-milk','',65),
    ('Cold Coffee','Whole milk','large','','oat-milk',65),
    ('Cold Coffee','House espresso beans','extra-shot','','',18),
    ('Margherita Pizza','Buffalo mozzarella','extra-cheese','','',60)
  ) as opt(menu_name, inventory_name, option_id, requires, excludes, quantity_delta)
  join public.menu_items m on m.cafe_id = cafe and m.name = opt.menu_name
  join public.inventory_items i on i.cafe_id = cafe and i.name = opt.inventory_name;

  for n in 1..8 loop
    table_status := case n when 1 then 'occupied' when 3 then 'occupied' when 4 then 'reserved'
      when 5 then 'occupied' when 6 then 'cleaning' else 'available' end;
    insert into public.cafe_tables(cafe_id, branch_id, number, name, zone, seats, status)
    values (cafe, branch, 'T' || lpad(n::text, 2, '0'), 'Table ' || lpad(n::text, 2, '0'),
      case when n <= 6 then 'Main floor' else 'Patio' end,
      (array[4,2,4,6,4,2,4,2])[n], table_status)
    returning id into table_id_value;
    table_ids := array_append(table_ids, table_id_value);
    insert into public.table_qr_codes(cafe_id, table_id, token)
    values (cafe, table_id_value, 'demo-ember-oak-t' || lpad(n::text, 2, '0'));
    session_id_value := null;
    if n in (1,3,5) then
      insert into public.table_sessions(cafe_id, table_id, opened_at, guests)
      values (cafe, table_id_value, now() - make_interval(mins => (array[29,0,17,0,5])[n]),
        case n when 1 then 3 when 3 then 2 else 1 end)
      returning id into session_id_value;
    end if;
    session_ids := array_append(session_ids, session_id_value);
  end loop;

  for n in 1..6 loop
    guest_name := (array['Maya Desai','Daniel Roy','Priya Shah','Arjun Mehta','Leah Thomas','Neel Rao'])[n];
    insert into public.customers(cafe_id, name, phone, email, points, visits, last_visit_at, created_at)
    values (cafe, guest_name, '+12025550' || (100+n)::text,
      lower(replace(guest_name,' ','.')) || '@example.com',
      (array[245,76,410,90,180,32])[n], (array[8,3,13,4,6,1])[n],
      now() - make_interval(days => (array[3,6,7,13,32,45])[n]), now() - interval '68 days')
    returning id into customer_id_value;
    customer_ids := array_append(customer_ids, customer_id_value);
  end loop;

  for day_offset in 0..6 loop
    for n in 1..(array[15,12,18,15,19,14,10])[day_offset + 1] loop
      ticket_number := ticket_number + 1;
      select * into product from public.menu_items where cafe_id = cafe
      order by name offset ((ticket_number + day_offset) % 9) limit 1;
      fixture_quantity := 1 + ((n + day_offset * 2) % 4);
      fixture_subtotal := fixture_quantity * product.price;
      fixture_tax := round(fixture_subtotal * 0.05);
      fixture_time := case when day_offset = 0
        then greatest(service_start, now() - make_interval(mins => n * 8 + 22))
        else service_start - make_interval(days => day_offset, hours => -9, mins => -n * 26) end;
      customer_id_value := customer_ids[1 + (n + day_offset) % 6];
      insert into public.orders(cafe_id, customer_id, number, source, status, subtotal, tax, total, created_at, updated_at)
      values (cafe, customer_id_value, '#' || ticket_number, (array['pos','takeaway','dine_in','pos'])[1 + n % 4],
        'completed', fixture_subtotal, fixture_tax, fixture_subtotal + fixture_tax, fixture_time, fixture_time + interval '2 minutes')
      returning id into order_id_value;
      insert into public.order_items(cafe_id, order_id, menu_item_id, name, quantity, unit_price, completed, created_at)
      values (cafe, order_id_value, product.id, product.name, fixture_quantity, product.price, true, fixture_time);
      insert into public.invoices(cafe_id, number, subtotal, tax, total, status, created_at)
      values (cafe, 'EO-' || ticket_number, fixture_subtotal, fixture_tax, fixture_subtotal + fixture_tax, 'paid', fixture_time)
      returning id into invoice_id_value;
      insert into public.payments(cafe_id, invoice_id, amount, method, status, created_at)
      values (cafe, invoice_id_value, fixture_subtotal + fixture_tax, (array['card','cash','upi'])[1 + n % 3],
        'completed', least(now(), fixture_time + interval '2 minutes'));
    end loop;
  end loop;

  for n in 1..3 loop
    select * into product from public.menu_items where cafe_id = cafe and name = (array['Avocado Toast','House Cappuccino','Margherita Pizza'])[n];
    table_id_value := table_ids[(array[1,3,1])[n]];
    session_id_value := session_ids[(array[1,3,1])[n]];
    customer_id_value := customer_ids[(array[1,2,1])[n]];
    fixture_time := greatest(service_start, now() - make_interval(mins => (array[21,9,3])[n]));
    fixture_subtotal := product.price * 2;
    fixture_tax := round(fixture_subtotal * 0.05);
    ticket_number := ticket_number + 1;
    insert into public.orders(cafe_id, table_id, table_session_id, customer_id, number, status,
      subtotal, tax, total, notes, estimate_minutes, created_at, updated_at)
    values (cafe, table_id_value, session_id_value, customer_id_value, '#' || ticket_number,
      (array['ready','preparing','new'])[n], fixture_subtotal, fixture_tax, fixture_subtotal + fixture_tax,
      case n when 3 then 'Please slice the pizza to share.' else '' end, product.prep_minutes, fixture_time, fixture_time)
    returning id into order_id_value;
    insert into public.order_items(cafe_id, order_id, menu_item_id, name, quantity, unit_price, completed, created_at)
    values (cafe, order_id_value, product.id, product.name, 2, product.price, n = 1, fixture_time);
    if n < 3 then
      perform public.consume_order_inventory(cafe, order_id_value);
    end if;
  end loop;

  insert into public.customer_visits(cafe_id, table_session_id, customer_id)
  values (cafe, session_ids[1], customer_ids[1]), (cafe, session_ids[3], customer_ids[2]);
  insert into public.service_request_types(cafe_id, name, icon, sort_order) values
    (cafe, 'Call waiter', 'bell', 10), (cafe, 'Water', 'glass-water', 20),
    (cafe, 'Tissues', 'hand', 30), (cafe, 'Cutlery', 'utensils', 40), (cafe, 'Request bill', 'receipt', 50);
  select id into request_type from public.service_request_types where cafe_id = cafe and name = 'Water';
  insert into public.service_requests(cafe_id, table_session_id, table_id, customer_id, type_id, type, notes)
  values (cafe, session_ids[1], table_ids[1], customer_ids[1], request_type, 'Water', 'One bottle, please.');
  insert into public.expenses(cafe_id, category, description, amount, spent_at) values
    (cafe, 'Ingredients', 'Morning bakery delivery', 275000, greatest(service_start, now() - interval '2 hours')),
    (cafe, 'Supplies', 'Counter and takeaway supplies', 180000, service_start - interval '1 day'),
    (cafe, 'Ingredients', 'Coffee roastery order', 420000, service_start - interval '2 days');
  insert into public.notifications(cafe_id, title, message, type, created_at) values
    (cafe, 'Table 01 is ready to serve', 'Two Avocado Toasts are ready at the kitchen pass.', 'order.ready', now() - interval '5 minutes'),
    (cafe, 'Maya Desai is back', 'Returning guest seated at Table 01.', 'customer.returned', now() - interval '21 minutes'),
    (cafe, 'Mozzarella is running low', 'Stock is below the minimum set for the kitchen.', 'inventory.low', now() - interval '42 minutes');
  insert into public.reservations(cafe_id, table_id, name, guests, starts_at)
  values (cafe, table_ids[4], 'Morgan Ellis', 4, now() + interval '2 hours');
  insert into public.waitlist(cafe_id, name, guests) values (cafe, 'Jamie Patel', 2);
  insert into public.complimentary_rules(cafe_id, name, menu_item_id, min_visits)
  select cafe, 'A brownie on your third visit', id, 3
  from public.menu_items where cafe_id = cafe and name = 'Chocolate Brownie';
  insert into public.campaigns(cafe_id, name, template_name, status, inactivity_days)
  values (cafe, 'We miss you', 'cafe_guest_reactivation', 'draft', 30);
  insert into public.suppliers(cafe_id,name,email) values (cafe, 'House Roastery', 'sales@example.com');
end
$$;
