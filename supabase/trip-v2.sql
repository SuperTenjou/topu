-- Run this if you ALREADY ran trip.sql before (adds "Where to?" support).
-- New installs: just run trip.sql, it already includes this.
alter table public.trip_items drop constraint if exists trip_items_kind_check;
alter table public.trip_items add constraint trip_items_kind_check
  check (kind in ('plan', 'idea', 'pack', 'place'));
alter table public.trip_items add column if not exists chosen boolean not null default false;
alter table public.trip_items add column if not exists dest text
  check (dest is null or char_length(dest) <= 80);

-- If you already tapped "Start planning" with the old JB, KL, Genting route,
-- this resets the route so you can decide together:
update public.trips set title = 'Our trip', stops = '[]'::jsonb;
