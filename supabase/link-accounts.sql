-- Run this AFTER you have created both accounts in
-- Authentication > Users > Add user (tick "Auto Confirm User").
-- Replace the two emails with the ones you used.

insert into public.profiles (id, role, display_name)
select id, 'her', 'Zarifah' from auth.users where email = 'toffu19@gmail.com'
on conflict (id) do update set role = excluded.role, display_name = excluded.display_name;

insert into public.profiles (id, role, display_name)
select id, 'him', 'Efey' from auth.users where email = 'efeys800@gmail.com'
on conflict (id) do update set role = excluded.role, display_name = excluded.display_name;

-- Check: this should show exactly 2 rows, one 'her' and one 'him'.
select p.role, p.display_name, u.email
from public.profiles p join auth.users u on u.id = p.id;
