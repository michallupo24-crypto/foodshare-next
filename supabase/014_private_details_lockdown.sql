-- FoodShare - stop exposing full addresses and personal details
-- Run this once in the Supabase Dashboard -> SQL Editor -> New query -> Run.
--
-- IMPORTANT: run only AFTER the new site version is deployed. The previous
-- version reads pickup_location directly, so its board and map would be empty.
--
-- The site promises that the exact address is only shared through chat, but
-- the full pickup_location - and every user's phone, birth year, last name
-- and gender - were readable by anyone through the REST API.

begin;

revoke select on public.food_items from authenticated, anon;
grant select (id, user_id, item_name, category, pickup_city, pickup_area, approx_lat, approx_lon,
              expiry_date, quantity, post_date, photo_url, photo_disabled)
  on public.food_items to authenticated, anon;

revoke select on public.profiles from authenticated, anon;
grant select (id, username, city, is_admin, login_count, trust_points, is_blocked, created_at)
  on public.profiles to authenticated, anon;

commit;
