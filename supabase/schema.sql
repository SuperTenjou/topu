-- 3yo Topu: database schema
-- Run this whole file once in Supabase: SQL Editor > New query > paste > Run.
--
-- Privacy model:
--   * Her cycle logs and symptoms NEVER come here. They stay on her phone.
--   * Only the next predicted dates are stored (cycle_forecast), so the daily
--     job knows when to send her reminders. Efey cannot read that table.
--   * If she turns on "share heads-up", the server sends Efey a short heads-up.

-- ---------- Who is who ----------
create table if not exists public.profiles (
  id           uuid primary key references auth.users on delete cascade,
  role         text not null check (role in ('her', 'him')),
  display_name text
);

create or replace function public.my_role()
returns text
language sql stable security definer
set search_path = public
as $$ select role from public.profiles where id = auth.uid() $$;

-- ---------- Push subscriptions (one per installed app) ----------
create table if not exists public.push_subscriptions (
  id           bigint generated always as identity primary key,
  user_id      uuid not null references auth.users on delete cascade,
  endpoint     text not null unique,
  subscription jsonb not null,
  created_at   timestamptz not null default now()
);

-- ---------- Her predicted dates (no logs, no symptoms) ----------
create table if not exists public.cycle_forecast (
  user_id        uuid primary key references auth.users on delete cascade,
  expected       date,
  window_start   date,
  window_end     date,
  period_start   date,
  period_end     date,
  period_length  int,
  share_heads_up boolean not null default false,
  updated_at     timestamptz not null default now()
);

-- ---------- Notes from Efey ----------
-- mode: 'now' = sent immediately, 'scheduled' = sent on send_on,
--       'period' = pool, one is delivered on each of her period days
create table if not exists public.notes (
  id         bigint generated always as identity primary key,
  body       text not null check (char_length(body) between 1 and 2000),
  mode       text not null check (mode in ('now', 'scheduled', 'period')),
  send_on    date,
  sent_at    timestamptz,
  read_at    timestamptz,
  created_at timestamptz not null default now()
);

-- ---------- Open-when letters ----------
create table if not exists public.letters (
  id         bigint generated always as identity primary key,
  title      text not null check (char_length(title) between 1 and 120),
  body       text not null check (char_length(body) between 1 and 5000),
  opened_at  timestamptz,
  created_at timestamptz not null default now()
);

-- ---------- Meetups ----------
-- messages: custom reminder text keyed by days left, e.g. {"7": "One week!"}
create table if not exists public.meetups (
  id         bigint generated always as identity primary key,
  meet_on    date not null,
  place      text,
  messages   jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- ---------- "Need you" taps ----------
create table if not exists public.pings (
  id         bigint generated always as identity primary key,
  kind       text not null check (kind in ('cramps', 'craving', 'miss_you')),
  note       text check (note is null or char_length(note) <= 300),
  seen_at    timestamptz,
  created_at timestamptz not null default now()
);

-- ---------- Server-only: stops the daily job sending twice ----------
create table if not exists public.notification_log (
  key     text primary key,
  sent_at timestamptz not null default now()
);

-- ---------- Row Level Security ----------
alter table public.profiles           enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.cycle_forecast     enable row level security;
alter table public.notes              enable row level security;
alter table public.letters            enable row level security;
alter table public.meetups            enable row level security;
alter table public.pings              enable row level security;
alter table public.notification_log   enable row level security; -- no policies: server only

create policy "read own profile" on public.profiles
  for select using (id = auth.uid());

create policy "own subscriptions" on public.push_subscriptions
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "her forecast" on public.cycle_forecast
  for all using (user_id = auth.uid() and public.my_role() = 'her')
  with check (user_id = auth.uid() and public.my_role() = 'her');

create policy "him manages notes" on public.notes
  for all using (public.my_role() = 'him') with check (public.my_role() = 'him');
create policy "her reads delivered notes" on public.notes
  for select using (public.my_role() = 'her' and sent_at is not null);

create policy "him manages letters" on public.letters
  for all using (public.my_role() = 'him') with check (public.my_role() = 'him');
create policy "her reads letters" on public.letters
  for select using (public.my_role() = 'her');

create policy "him manages meetups" on public.meetups
  for all using (public.my_role() = 'him') with check (public.my_role() = 'him');
create policy "her reads meetups" on public.meetups
  for select using (public.my_role() = 'her');

create policy "him reads pings" on public.pings
  for select using (public.my_role() = 'him');
create policy "him marks pings seen" on public.pings
  for update using (public.my_role() = 'him') with check (public.my_role() = 'him');

-- Her small actions go through these functions, so she can only change
-- read/opened time, never the text Efey wrote.
create or replace function public.mark_note_read(note_id bigint)
returns void language sql security definer set search_path = public as $$
  update public.notes set read_at = coalesce(read_at, now())
  where id = note_id and sent_at is not null and public.my_role() = 'her';
$$;

create or replace function public.open_letter(letter_id bigint)
returns void language sql security definer set search_path = public as $$
  update public.letters set opened_at = coalesce(opened_at, now())
  where id = letter_id and public.my_role() = 'her';
$$;

revoke execute on function public.mark_note_read(bigint) from anon;
revoke execute on function public.open_letter(bigint) from anon;
