-- 3yo Topu v4: Zarifah can share her cycle with Efey (her choice, off by default).
-- Run once in Supabase: SQL Editor > New query > paste > Run.
alter table public.cycle_forecast add column if not exists share_full boolean not null default false;
alter table public.cycle_forecast add column if not exists shared jsonb;   -- her periods (+ logs if she allows)

-- Efey can read her cycle only while she has sharing switched on.
create policy "him reads shared cycle" on public.cycle_forecast
  for select using (public.my_role() = 'him' and share_full);
