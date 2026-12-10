import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const cafe = '11111111-1111-4111-8111-111111111111';
const otherCafe = '22222222-2222-4222-8222-222222222222';
const user = '33333333-3333-4333-8333-333333333333';
let pg: PGlite;

beforeAll(async () => {
  pg = await PGlite.create('memory://');
  // Emulate the limited Supabase surface the app migrations depend on. The
  // authorization policies still execute in PostgreSQL under client roles.
  await pg.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable
      as $$select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid$$;
    create schema storage;
    create table storage.buckets(
      id text primary key, name text, public boolean,
      file_size_limit integer, allowed_mime_types text[]
    );
    create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text);
    alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated;
    grant select, insert, update, delete on storage.objects to authenticated;
    create publication supabase_realtime;
  `);
  const migrations = new URL('../migrations/', import.meta.url);
  for (const name of (await readdir(migrations)).filter((file) => file.endsWith('.sql')).sort()) {
    await pg.exec(await readFile(new URL(name, migrations), 'utf8'));
  }
  await pg.exec(await readFile(new URL('../demo.sql', import.meta.url), 'utf8'));
  await pg.query('insert into auth.users(id) values ($1)', [user]);
  await pg.query('update public.cafe_memberships set user_id=$1 where cafe_id=$2 and role=$3', [user, cafe, 'owner']);
  await pg.query('insert into public.cafes(id,slug,name) values ($1,$2,$3)', [otherCafe, 'other-cafe', 'Another Café']);
}, 30_000);

afterAll(async () => {
  await pg.close();
});

describe('PostgreSQL invariants', () => {
  it('keeps one open table session and one customer per phone per café', async () => {
    await expect(pg.query(
      'insert into public.table_sessions(cafe_id,table_id) select cafe_id,id from public.cafe_tables where cafe_id=$1 and number=$2',
      [cafe, 'T05'],
    )).rejects.toMatchObject({ code: '23505' });
    await expect(pg.query(
      'insert into public.customers(cafe_id,name,phone) select cafe_id,name,phone from public.customers where cafe_id=$1 limit 1',
      [cafe],
    )).rejects.toMatchObject({ code: '23505' });
    await expect(pg.query(
      'insert into public.customers(cafe_id,name,phone) select $1,name,phone from public.customers where cafe_id=$2 limit 1',
      [otherCafe, cafe],
    )).resolves.toBeTruthy();
  });

  it('rejects cross-tenant references and duplicate payment keys', async () => {
    await expect(pg.query(
      'insert into public.table_sessions(cafe_id,table_id) select $1,id from public.cafe_tables where cafe_id=$2 limit 1',
      [otherCafe, cafe],
    )).rejects.toMatchObject({ code: '23503' });
    await expect(pg.query(
      'insert into public.payments(cafe_id,amount,method,idempotency_key) select cafe_id,amount,method,idempotency_key from public.payments where cafe_id=$1 limit 1',
      [cafe],
    )).rejects.toMatchObject({ code: '23505' });
  });

  it('deducts recipe ingredients once when an order is processed again', async () => {
    const { rows } = await pg.query<{ id: string }>(
      'select id from public.orders where cafe_id=$1 and status=$2 limit 1', [cafe, 'new'],
    );
    const order = rows[0].id;
    const first = await pg.query<{ changed: number }>(
      'select public.consume_order_inventory($1,$2) as changed', [cafe, order],
    );
    const second = await pg.query<{ changed: number }>(
      'select public.consume_order_inventory($1,$2) as changed', [cafe, order],
    );
    expect(first.rows[0].changed).toBeGreaterThan(0);
    expect(second.rows[0].changed).toBe(0);
  });

  it('uses the selected recipe size, milk substitution and extra shot', async () => {
    await pg.transaction(async (tx) => {
      const order = (await tx.query<{ id: string }>(
        "insert into public.orders(cafe_id,number) values ($1,'OPTION-TEST') returning id", [cafe],
      )).rows[0].id;
      await tx.query(
        `insert into public.order_items(cafe_id,order_id,menu_item_id,name,quantity,unit_price,customizations)
         select cafe_id,$2,id,name,2,price,$3 from public.menu_items where cafe_id=$1 and name='House Cappuccino'`,
        [cafe, order, JSON.stringify({ variant: { id: 'large' }, addons: [{ id: 'oat-milk' }, { id: 'extra-shot' }] })],
      );
      await tx.query('select public.consume_order_inventory($1,$2)', [cafe, order]);
      const result = await tx.query(
        `select i.name,t.quantity::int as quantity
         from public.inventory_transactions t join public.inventory_items i
         on (t.cafe_id,t.inventory_item_id)=(i.cafe_id,i.id)
         where t.cafe_id=$1 and t.order_id=$2 order by i.name`, [cafe, order],
      );
      expect(result.rows).toEqual([
        { name: 'House espresso beans', quantity: -72 },
        { name: 'Oat milk', quantity: -420 },
      ]);
    });
  });

  it('records explicit marketing opt-ins and opt-outs without recording default opt-ins', async () => {
    const customer = (await pg.query<{ id: string }>(
      "select id from public.customers where cafe_id=$1 and name='Maya Desai'", [cafe],
    )).rows[0].id;
    const records = 'select channel,granted from public.customer_consents where cafe_id=$1 and customer_id=$2 order by created_at';
    expect((await pg.query(records, [cafe, customer])).rows).toEqual([]);
    await pg.query('update public.customers set marketing_consent=true where cafe_id=$1 and id=$2', [cafe, customer]);
    await pg.query('update public.customers set marketing_consent=false where cafe_id=$1 and id=$2', [cafe, customer]);
    expect((await pg.query(records, [cafe, customer])).rows).toEqual([
      { channel: 'whatsapp', granted: true },
      { channel: 'whatsapp', granted: false },
    ]);
  });

  it('limits realtime and storage reads to the authenticated café', async () => {
    await pg.query('insert into public.outbox_events(cafe_id,topic) values ($1,$3),($2,$3)', [cafe, otherCafe, 'menu.updated']);
    await pg.query(
      'insert into storage.objects(bucket_id,name) values ($3,$1),($3,$2)',
      [`${cafe}/coffee.webp`, `${otherCafe}/coffee.webp`, 'menu-images'],
    );
    const allowed = await pg.transaction(async (tx) => {
      await tx.exec('set local role authenticated');
      await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [user]);
      return {
        events: (await tx.query('select cafe_id from public.outbox_events')).rows,
        images: (await tx.query('select name from storage.objects')).rows,
        access: (await tx.query(
          "select has_table_privilege(current_user, 'public.customers', 'SELECT') as customers, "
            + "has_table_privilege(current_user, 'public.otp_challenges', 'SELECT') as otp, "
            + "has_function_privilege(current_user, 'public.consume_order_inventory(uuid,uuid)', 'EXECUTE') as inventory",
        )).rows,
      };
    });
    expect(allowed.events).toEqual([{ cafe_id: cafe }]);
    expect(allowed.images).toEqual([{ name: `${cafe}/coffee.webp` }]);
    expect(allowed.access).toEqual([{ customers: false, otp: false, inventory: false }]);
    expect((await pg.query('select tablename from pg_publication_tables where pubname=$1', ['supabase_realtime'])).rows).toEqual([
      { tablename: 'outbox_events' },
    ]);
  });
});
