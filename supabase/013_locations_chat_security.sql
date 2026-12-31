-- FoodShare - real map locations, better chat, and security fixes
-- Run this once in the Supabase Dashboard -> SQL Editor -> New query -> Run.
-- (Run after 012_my_profile.sql.)
--
-- Safe to run while the PREVIOUS version of the site is still live: it only
-- adds things and closes holes the old site never relied on. Run it BEFORE
-- deploying the new code, then run 014 after the deploy.

begin;

-- ── 1. photos from the very first post ──
drop trigger if exists food_items_photo_eligibility on public.food_items;
drop function if exists public.enforce_photo_eligibility();

-- ── 2. approximate, public location for every item ──
-- lat/lon stay unreadable (see 008). These columns are derived from them,
-- snapped to a fixed ~300 m grid: close enough to put the pin in the right
-- neighbourhood, too coarse to reveal the building. A fixed grid (instead of
-- random noise) means repeated reads can't be averaged back to the real spot.
alter table public.food_items
  add column if not exists approx_lat double precision
    generated always as (round((lat / 0.003)::numeric)::double precision * 0.003) stored,
  add column if not exists approx_lon double precision
    generated always as (round((lon / 0.003)::numeric)::double precision * 0.003) stored,
  -- street / neighbourhood only: everything from the first digit or comma on is dropped
  add column if not exists pickup_area text
    generated always as (nullif(trim(regexp_replace(pickup_location, '[0-9,].*$', '')), '')) stored;

grant select (approx_lat, approx_lon, pickup_area) on public.food_items to authenticated, anon;

alter table public.food_items drop constraint if exists food_items_lat_lon_valid;
alter table public.food_items add constraint food_items_lat_lon_valid
  check ((lat is null) = (lon is null) and lat between -90 and 90 and lon between -180 and 180) not valid;

-- owners can fix a location after posting / registering
grant update (lat, lon) on public.food_items to authenticated;
grant update (lat, lon) on public.profiles to authenticated;

-- the distance is now measured to the approximate point. People can change
-- their own location, so an exact distance could be used to trilaterate the
-- exact address.
create or replace function public.item_distance_km(target_item bigint)
returns double precision
language sql
stable
security definer
set search_path = public
as $$
  select 6371 * 2 * asin(least(1, sqrt(
    power(sin(radians(f.approx_lat - p.lat) / 2), 2) +
    cos(radians(p.lat)) * cos(radians(f.approx_lat)) * power(sin(radians(f.approx_lon - p.lon) / 2), 2)
  )))
  from profiles p, food_items f
  where p.id = auth.uid() and f.id = target_item
    and p.lat is not null and p.lon is not null
    and f.approx_lat is not null and f.approx_lon is not null;
$$;

-- full address + exact point, only for the item's owner (or an admin editing it)
create or replace function public.my_item_details(target_item bigint)
returns table (pickup_location text, lat double precision, lon double precision)
language sql
stable
security definer
set search_path = public
as $$
  select f.pickup_location, f.lat, f.lon
  from food_items f
  where f.id = target_item
    and (f.user_id = auth.uid()
      or exists (select 1 from profiles p where p.id = auth.uid() and p.is_admin));
$$;
revoke execute on function public.my_item_details(bigint) from public, anon;
grant execute on function public.my_item_details(bigint) to authenticated;

-- ── 3. own profile, now with everything the signed-in user needs ──
drop function if exists public.my_profile();
create function public.my_profile()
returns table (
  id uuid, username text, first_name text, last_name text,
  phone_prefix text, phone_number text, birth_year int, gender text,
  city text, address text, trust_points int, is_blocked boolean,
  created_at timestamptz, is_admin boolean, login_count int,
  lat double precision, lon double precision
)
language sql
stable
security definer
set search_path = public
as $$
  select p.id, p.username, p.first_name, p.last_name, p.phone_prefix, p.phone_number,
         p.birth_year, p.gender, p.city, p.address, p.trust_points, p.is_blocked,
         p.created_at, p.is_admin, p.login_count, p.lat, p.lon
  from profiles p
  where p.id = auth.uid();
$$;
revoke execute on function public.my_profile() from public, anon;
grant execute on function public.my_profile() to authenticated;

-- ── 4. conversation list with who wrote last, message type and item ──
create index if not exists messages_receiver_idx on public.messages (receiver_id, sender_id, created_at);

drop function if exists public.list_conversations();
create function public.list_conversations()
returns table (
  other_user_id uuid, other_username text,
  last_message text, last_message_at timestamptz, unread_count bigint,
  last_message_type text, last_sender_id uuid, last_read_at timestamptz,
  item_id bigint, item_name text
)
language sql
stable
security definer
set search_path = public
as $$
  with mine as (
    select m.*, case when m.sender_id = auth.uid() then m.receiver_id else m.sender_id end as other_id
    from messages m
    where m.sender_id = auth.uid() or m.receiver_id = auth.uid()
  ), last as (
    select distinct on (other_id) * from mine order by other_id, created_at desc, id desc
  ), last_item as (
    select distinct on (other_id) other_id, item_id
    from mine where item_id is not null order by other_id, created_at desc, id desc
  ), unread as (
    select other_id, count(*) as n
    from mine where receiver_id = auth.uid() and read_at is null group by other_id
  )
  select o.id, o.username, l.body, l.created_at, coalesce(u.n, 0),
         l.message_type, l.sender_id, l.read_at, f.id, f.item_name
  from last l
  join profiles o on o.id = l.other_id
  left join unread u on u.other_id = l.other_id
  left join last_item li on li.other_id = l.other_id
  left join food_items f on f.id = li.item_id
  order by l.created_at desc;
$$;
revoke execute on function public.list_conversations() from public, anon;
grant execute on function public.list_conversations() to authenticated;

-- ── 5. security fixes ──
-- INSERT was never restricted per column, so anyone registering through the
-- API could create their own profile with is_admin = true.
revoke insert on public.profiles from authenticated, anon;
grant insert (id, username, first_name, last_name, phone_prefix, phone_number, birth_year, gender, city, address, lat, lon)
  on public.profiles to authenticated;

revoke insert on public.food_items from authenticated, anon;
grant insert (user_id, item_name, category, pickup_city, pickup_location, expiry_date, quantity, photo_url, lat, lon)
  on public.food_items to authenticated;

-- a receiver could rewrite the text of messages they received; reading is
-- marked only through mark_conversation_read()
revoke insert, update on public.messages from authenticated, anon;
grant insert (sender_id, receiver_id, item_id, body, message_type) on public.messages to authenticated;

-- blocking a user only stopped the login form; enforce it in the database too
create or replace function public.is_active_user()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from profiles where id = auth.uid() and not is_blocked);
$$;
revoke execute on function public.is_active_user() from public, anon;
grant execute on function public.is_active_user() to authenticated;

drop policy if exists "blocked users cannot post items" on public.food_items;
create policy "blocked users cannot post items"
  on public.food_items as restrictive for insert to authenticated
  with check (public.is_active_user());

drop policy if exists "blocked users cannot send messages" on public.messages;
create policy "blocked users cannot send messages"
  on public.messages as restrictive for insert to authenticated
  with check (public.is_active_user() and sender_id <> receiver_id);

drop policy if exists "blocked users cannot edit items" on public.food_items;
create policy "blocked users cannot edit items"
  on public.food_items as restrictive for update to authenticated
  using (public.is_active_user());

drop policy if exists "blocked users cannot review" on public.reviews;
create policy "blocked users cannot review"
  on public.reviews as restrictive for insert to authenticated
  with check (public.is_active_user());

drop policy if exists "blocked users cannot report photos" on public.photo_reports;
create policy "blocked users cannot report photos"
  on public.photo_reports as restrictive for insert to authenticated
  with check (public.is_active_user());

-- without a login auth.uid() is null, so the old permission check never
-- raised and anyone could read other people's pickup times
create or replace function public.get_pickup_slots(target_item bigint, target_user uuid)
returns table (id bigint, slot_date date, start_time time, end_time time)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid;
begin
  select food_items.user_id into v_owner from food_items where food_items.id = target_item;
  if v_owner is null then
    raise exception 'המוצר לא נמצא';
  end if;

  if auth.uid() is null
     or (auth.uid() <> target_user and auth.uid() <> v_owner and target_user <> v_owner) then
    raise exception 'אין הרשאה';
  end if;

  return query
    select p.id, p.slot_date, p.start_time, p.end_time
    from pickup_slots p
    where p.item_id = target_item and p.user_id = target_user
    order by p.slot_date, p.start_time;
end;
$$;
revoke execute on function public.get_pickup_slots(bigint, uuid) from public, anon;

-- dismissing one report must not reveal a photo that has another open or upheld report
create or replace function public.resolve_photo_report(report_id bigint, upheld boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item_id bigint;
  v_reporter_id uuid;
begin
  if not exists (select 1 from profiles where id = auth.uid() and is_admin = true) then
    raise exception 'only an admin can resolve a report';
  end if;

  update photo_reports
    set status = case when upheld then 'upheld' else 'dismissed' end,
        resolved_at = now(), resolved_by = auth.uid()
    where id = report_id and status = 'pending'
    returning item_id, reporter_id into v_item_id, v_reporter_id;

  if v_item_id is null then
    raise exception 'report not found or already resolved';
  end if;

  if upheld then
    update profiles set trust_points = trust_points - 15
      where id = (select user_id from food_items where id = v_item_id);
  else
    update profiles set trust_points = trust_points - 10 where id = v_reporter_id;
    update food_items set photo_disabled = exists (
      select 1 from photo_reports r where r.item_id = v_item_id and r.status in ('pending', 'upheld')
    ) where id = v_item_id;
  end if;
end;
$$;

commit;
