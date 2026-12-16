-- 3yo Topu v3: spending tracker + shared Vault (files and notes)
-- Run once in Supabase: SQL Editor > New query > paste > Run.
-- Needs trip.sql to have been run first.

-- ---------- Spending ----------
create table if not exists public.expenses (
  id          bigint generated always as identity primary key,
  amount      numeric(10, 2) not null check (amount > 0 and amount < 1000000),
  category    text not null check (category in ('food', 'activities', 'fuel', 'hotel', 'flight', 'transport', 'shopping', 'other')),
  note        text check (note is null or char_length(note) <= 200),
  spent_on    date not null default ((now() at time zone 'Asia/Kuala_Lumpur')::date),
  trip_id     bigint references public.trips on delete set null,
  receipt_id  bigint,  -- a vault_items row
  created_by  text not null check (created_by in ('her', 'him')),
  created_at  timestamptz not null default now()
);
create index if not exists expenses_day on public.expenses (spent_on);

-- ---------- Vault: files and notes, shared by both ----------
create table if not exists public.vault_items (
  id            bigint generated always as identity primary key,
  kind          text not null check (kind in ('file', 'note')),
  title         text not null check (char_length(title) between 1 and 120),
  folder        text not null default 'Important' check (char_length(folder) between 1 and 40),
  body          text check (body is null or char_length(body) <= 10000),       -- note text
  checklist     jsonb not null default '[]'::jsonb,                              -- [{"t": "Sunscreen", "done": false}]
  file_path     text,                                                            -- path in the 'vault' storage bucket
  file_type     text,
  file_size     bigint,
  expires_on    date,
  trip_item_id  bigint references public.trip_items on delete set null,          -- attached to a trip plan item
  created_by    text not null check (created_by in ('her', 'him')),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
alter table public.expenses
  drop constraint if exists expenses_receipt_fk,
  add constraint expenses_receipt_fk foreign key (receipt_id) references public.vault_items on delete set null;

alter table public.expenses    enable row level security;
alter table public.vault_items enable row level security;
create policy "both track spending" on public.expenses
  for all using (public.my_role() in ('her', 'him')) with check (public.my_role() in ('her', 'him'));
create policy "both use the vault" on public.vault_items
  for all using (public.my_role() in ('her', 'him')) with check (public.my_role() in ('her', 'him'));

grant select, insert, update, delete on public.expenses, public.vault_items to authenticated, service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;

-- ---------- File storage (private bucket, 50 MB per file) ----------
insert into storage.buckets (id, name, public, file_size_limit)
values ('vault', 'vault', false, 52428800)
on conflict (id) do nothing;

create policy "both read vault files" on storage.objects
  for select to authenticated using (bucket_id = 'vault' and public.my_role() in ('her', 'him'));
create policy "both upload vault files" on storage.objects
  for insert to authenticated with check (bucket_id = 'vault' and public.my_role() in ('her', 'him'));
create policy "both delete vault files" on storage.objects
  for delete to authenticated using (bucket_id = 'vault' and public.my_role() in ('her', 'him'));
