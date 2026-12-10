-- Run in the Supabase SQL Editor after the schema migration.
-- Uses the sole confirmed email account in Authentication > Users.
do $cafe_owner$
declare
  owner_email text;
  owner_name text := 'Cafe Owner';
  cafe_name text := 'My Cafe';
  cafe_slug text := 'my-cafe';
  cafe_currency text := 'INR';
  cafe_timezone text := 'Asia/Kolkata';
  auth_user_id uuid;
  confirmed_users integer;
  new_cafe_id uuid;
begin
  select count(*) into confirmed_users
  from auth.users u
  where u.email_confirmed_at is not null and u.email is not null;

  if confirmed_users <> 1 then
    raise exception 'Expected exactly one confirmed email account, found %.', confirmed_users;
  end if;

  select u.id, lower(btrim(u.email)) into auth_user_id, owner_email
  from auth.users u
  where u.email_confirmed_at is not null and u.email is not null;

  if exists (select 1 from public.cafes c where c.slug = cafe_slug) then
    raise exception 'This cafe slug already exists. Check the cafe membership before running setup again.';
  end if;

  insert into public.cafes (slug, name, currency, timezone)
  values (cafe_slug, cafe_name, cafe_currency, cafe_timezone)
  returning id into new_cafe_id;

  insert into public.branches (cafe_id, name)
  values (new_cafe_id, 'Main outlet');

  insert into public.cafe_memberships (cafe_id, user_id, email, name, role)
  values (new_cafe_id, auth_user_id, owner_email, owner_name, 'owner');
end
$cafe_owner$;

select 'Cafe and owner access created successfully' as status;
