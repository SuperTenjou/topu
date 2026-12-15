-- 3yo Topu v2: shared trip planner
-- Run this once in Supabase: SQL Editor > New query > paste > Run.
-- Both of you can read and edit everything in these two tables.

create table if not exists public.trips (
  id         bigint generated always as identity primary key,
  title      text not null default 'Our trip' check (char_length(title) between 1 and 80),
  start_on   date,
  end_on     date,
  stops      jsonb not null default '[]'::jsonb,   -- ["Johor Bahru", "Kuala Lumpur", ...]
  created_at timestamptz not null default now()
);

-- kind: 'place' (destination option), 'plan' (on the itinerary), 'idea' (maybe), 'pack' (packing list)
create table if not exists public.trip_items (
  id          bigint generated always as identity primary key,
  trip_id     bigint not null references public.trips on delete cascade,
  kind        text not null check (kind in ('plan', 'idea', 'pack', 'place')),
  title       text not null check (char_length(title) between 1 and 120),
  day         date,
  at_time     text check (at_time is null or at_time ~ '^\d{2}:\d{2}$'),
  place       text check (place is null or char_length(place) <= 120),
  note        text check (note is null or char_length(note) <= 1000),
  category    text not null default 'fun' check (category in ('transport', 'stay', 'food', 'fun', 'other')),
  cost        numeric(10, 2) check (cost is null or cost >= 0),
  booked      boolean not null default false,
  done        boolean not null default false,
  owner       text not null default 'both' check (owner in ('her', 'him', 'both')),  -- packing: whose bag
  liked_her   boolean not null default false,
  liked_him   boolean not null default false,
  chosen      boolean not null default false,               -- place: on the route
  dest        text check (dest is null or char_length(dest) <= 80), -- idea/plan: for which place
  created_by  text not null check (created_by in ('her', 'him')),
  created_at  timestamptz not null default now()
);
create index if not exists trip_items_trip on public.trip_items (trip_id, kind);

alter table public.trips      enable row level security;
alter table public.trip_items enable row level security;

create policy "both plan trips" on public.trips
  for all using (public.my_role() in ('her', 'him')) with check (public.my_role() in ('her', 'him'));
create policy "both plan trip items" on public.trip_items
  for all using (public.my_role() in ('her', 'him')) with check (public.my_role() in ('her', 'him'));

grant select, insert, update, delete on public.trips, public.trip_items to authenticated, service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
