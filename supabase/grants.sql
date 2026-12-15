-- Run this once in Supabase SQL Editor if the apps say "permission denied".
-- It lets signed-in users and the server functions reach the tables.
-- Row Level Security still decides exactly what each person can see or change.
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to authenticated, service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
grant execute on function public.my_role() to authenticated, service_role;
grant execute on function public.mark_note_read(bigint) to authenticated;
grant execute on function public.open_letter(bigint) to authenticated;
