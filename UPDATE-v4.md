# Update v4: page drop menu, Spending, Vault, and "Let Efey see my cycle"

This replaces the v3 zip (it includes everything from v3).
Your `shared/config.js` and `README.md` are not in this zip, so your keys and notes stay.

1. Copy the files into your topu folder (PowerShell, from C:\topu):
   Expand-Archive -Path "$env:USERPROFILE\Downloads\topu-v4-update.zip" -DestinationPath "$env:TEMP\topu-v4" -Force
   Copy-Item -Path "$env:TEMP\topu-v4\topu\*" -Destination "C:\topu" -Recurse -Force

2. Supabase > SQL Editor, run these in order (skip any you already ran):
   - supabase/trip.sql   (trip planner)
   - supabase/v3.sql     (spending, Vault, file storage)
   - supabase/v4.sql     (cycle sharing)

3. Deploy both functions again:
   npx supabase functions deploy daily --no-verify-jwt --use-api
   npx supabase functions deploy notify --use-api

4. cron-job.org: add a SECOND job for the evening spending summary
   - URL: https://uijjxqvhvcaiwdcqkwus.supabase.co/functions/v1/daily?run=evening
   - Every day at 22:00, Asia/Kuala_Lumpur
   - POST, same x-cron-secret header as the morning job

5. Push:
   git add .
   git commit -m "v4: page drop menu, spending, vault, cycle sharing"
   git push

6. Wait a minute, then close both apps fully and reopen (twice if it still shows the old bottom tabs).

7. Zarifah turns on sharing herself: menu > You > Sharing > "Let Efey see my cycle"
   (and "Also share flow and how I feel" if she wants).

Privacy, updated: her cycle stays on her phone unless she turns sharing on.
When on, her period dates (and flow and symptoms if she allows) are stored in
Supabase so your portal can show them. Her written day notes never leave her phone.
Turning it off removes the shared copy on the next sync.
