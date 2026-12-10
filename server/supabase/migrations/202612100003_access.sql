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
