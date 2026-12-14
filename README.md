# 3yo Topu

A cycle tracker made for Zarifah, plus a private admin portal for Efey.

| Part | What it is | Where it lives |
|---|---|---|
| **Her app** (`app/`) | Cycle ring, calendar, notes and letters from you, meetup countdown, "Tell Efey" buttons | GitHub Pages, installed on her iPhone Home Screen |
| **Your portal** (`admin/`) | Write notes, open-when letters, set meetups, see her taps | GitHub Pages, installed on your iPhone Home Screen |
| **Backend** (`supabase/`) | Database + 2 small functions that send notifications | Supabase (free plan) |
| **Daily alarm** | Calls the `daily` function every morning at 8am | cron-job.org (free) |

Everything here is free. Total setup time: about 1 to 2 hours.

---

## What is stored where (read this to her too)

| Data | Where | Who can see it |
|---|---|---|
| Her period dates, flow, symptoms, notes | **Only on her phone** | Only her |
| Next predicted dates (no logs) | Supabase | Only the server, to send her reminders |
| Your notes, letters, meetups | Supabase | You and her |
| Her "Cramps / Craving / Miss you" taps | Supabase | You |

If she turns on **Give Efey a heads-up** (in her You tab), you get a notification 3 days before her window and when her period starts. It is off by default.

---

## Step 0. Tools

Yes, use **VS Code**. You also need:

- **Node.js** (you already have it from your Electron work). Check: `node -v`
- **Git** and a **GitHub** account
- A **Supabase** account: https://supabase.com
- A **cron-job.org** account: https://cron-job.org

Open this folder in VS Code: **File > Open Folder > topu**. Use the VS Code terminal (**Terminal > New Terminal**) for every command below. Run them from the `topu` folder.

---

## Step 1. Create the Supabase project

1. Supabase dashboard > **New project**. Name: `topu`. Region: **Southeast Asia (Singapore)**. Save the database password somewhere safe.
2. Wait until it finishes setting up.
3. Turn off public sign-ups, so only the two accounts you create can exist:
   **Authentication > Sign In / Providers** > turn off **Allow new users to sign up** > Save.

## Step 2. Create the tables

1. **SQL Editor > New query**.
2. Open `supabase/schema.sql` in VS Code, copy everything, paste it in, click **Run**. You should see "Success. No rows returned".

## Step 3. Create the two accounts

1. **Authentication > Users > Add user > Create new user**.
   - Her account: her email + a password you choose. Tick **Auto Confirm User**.
   - Your account: your email + a different password. Tick **Auto Confirm User**.
2. Open `supabase/link-accounts.sql`, replace `HER_EMAIL_HERE` and `YOUR_EMAIL_HERE`, then run it in the SQL Editor.
   The last query should show 2 rows: one `her`, one `him`.

## Step 4. Fill in `shared/config.js`

1. Generate your notification keys:
   ```
   node tools/generate-vapid-keys.mjs
   ```
   It prints two things. Keep the terminal open.
2. In Supabase: **Project Settings > API Keys**. Copy the **anon / publishable** key (never the service_role or secret key). Your project URL is on **Project Settings > Data API** (looks like `https://abcd1234.supabase.co`).
3. Open `shared/config.js` and fill in:
   - `SUPABASE_URL`: your project URL
   - `SUPABASE_KEY`: the anon / publishable key
   - `VAPID_PUBLIC_KEY`: the **first** thing the key script printed
4. Rewrite `WELCOME_MESSAGE` in your own words. She sees it once, the first time she opens the app.

## Step 5. Put the functions online

1. Copy `supabase/.env.secrets.example` to `supabase/.env.secrets` and fill it in:
   - `VAPID_KEYS_JSON`: the **second** thing the key script printed (one long line), inside the single quotes
   - `CRON_SECRET`: a long random string. Make one with:
     ```
     node -e "console.log(crypto.randomUUID() + crypto.randomUUID())"
     ```
     Save it, you need it again in Step 7.

   `.env.secrets` is in `.gitignore`, so it never goes to GitHub.

2. Log in and link the CLI (it runs through `npx`, so nothing to install). Your project ref is the `abcd1234` part of your URL.
   ```
   npx supabase login
   npx supabase init
   npx supabase link --project-ref uijjxqvhvcaiwdcqkwus
   ```
   If `init` asks about VS Code settings for Deno, answer **y**.

3. Upload the secrets and deploy both functions:
   ```
   npx supabase secrets set --env-file supabase/.env.secrets --use-api
   npx supabase functions deploy daily --no-verify-jwt --use-api
   npx supabase functions deploy notify --use-api
   ```
   If deploy complains about Docker, add `--use-api` to the end of each deploy command.

4. Test the daily function. In PowerShell (Windows):
   ```
   Invoke-RestMethod -Method Post -Uri "https://uijjxqvhvcaiwdcqkwus.supabase.co/rest/v1/" -Headers @{"x-cron-secret"="9419b088-1bdb-4c29-96bf-87eaa02748f48b93e6bd-1a76-487a-95d8-2baae0078a23"}
   ```
   On Mac/Linux or Git Bash:
   ```
   curl -X POST "https://YOUR_PROJECT_REF.supabase.co/functions/v1/daily" -H "x-cron-secret: YOUR_CRON_SECRET"
   ```
   You should get back `ok: True` (or `{"ok":true,...}`). A 401 means the secret doesn't match.

## Step 6. Put the apps online (GitHub Pages)

1. On GitHub, create a new **public** repository named `topu` (GitHub Pages is free for public repos). Leave it empty.
2. In the VS Code terminal:
   ```
   git init
   git add .
   git commit -m "3yo Topu v1"
   git branch -M main
   git remote add origin https://github.com/YOUR_GITHUB_USERNAME/topu.git
   git push -u origin main
   ```
   Before pushing, check that `supabase/.env.secrets` is **not** in the list from `git status`.
3. On GitHub: **Settings > Pages > Build and deployment**: Source **Deploy from a branch**, branch **main**, folder **/ (root)** > Save.
4. After a minute or two your links are:
   - Her app: `https://YOUR_GITHUB_USERNAME.github.io/topu/app/`
   - Your portal: `https://YOUR_GITHUB_USERNAME.github.io/topu/admin/`

The repo being public is fine: nothing secret is in it. The anon key is meant to be public, and the database only lets each signed-in account do what it should.

## Step 7. The daily alarm (cron-job.org)

1. cron-job.org > **Create cronjob**.
2. URL: `https://YOUR_PROJECT_REF.supabase.co/functions/v1/daily`
3. Schedule: every day at **08:00**, time zone **Asia/Kuala_Lumpur**.
4. **Advanced**: request method **POST**, add a header `x-cron-secret` with your `CRON_SECRET`.
5. Turn on email alerts for failures, then save. Use **Test run** to check it returns 200.

This one job sends everything that's due (period reminders, scheduled notes, meetup countdowns), and because it reads and writes the database every day, your free Supabase project never counts as inactive.

## Step 8. Install your portal (do this first)

1. On your iPhone, open your portal link in **Safari**.
2. **Share > Add to Home Screen > Add**.
3. Open **Topu Admin from the Home Screen icon** (notifications only work from the icon, not from Safari).
4. Sign in with **your** account. Tap **Turn on notifications**, allow, then **Send a test**.
5. Set things up before she installs:
   - **Meetup** tab: add 17 May 2027, the place, and your own reminder messages.
   - **Notes** tab: add a few notes to the **Period days** pool.
   - **Letters** tab: write one or two "Open when..." letters.

## Step 9. Install on her iPhone

Send her the app link, her email, and her password (send the password in a separate message). She does:

1. Open the link in **Safari** > **Share > Add to Home Screen > Add**.
2. Open **3yo Topu from the Home Screen icon**.
3. Sign in, read your welcome message, enter when her last period started (1 December).
4. **You** tab > **Turn on notifications** > Allow > **Send a test**.

With 1 December logged and her usual 23 to 27 days, the app shows her window as **24 to 28 Dec** (most likely around **26 Dec**). She gets a heads-up on 21 Dec and a reminder on 24 Dec.

---

## Updating the app later

Edit the files, then:
```
git add .
git commit -m "what you changed"
git push
```
GitHub Pages updates in about a minute. The apps load the newest files whenever they're online.
If you change a function in `supabase/functions/`, deploy it again with the same `npx supabase functions deploy ...` command.

## If something doesn't work

| Problem | Fix |
|---|---|
| "Not set up yet" | `shared/config.js` still has the `YOUR-...` placeholders. |
| "Wrong account" | Run `link-accounts.sql` again with the right emails. |
| No "Turn on notifications" button | The app was opened in Safari, not from the Home Screen icon. |
| Test notification never arrives | Check Supabase **Edge Functions > notify > Logs**. Most often `VAPID_KEYS_JSON` was pasted wrong, or `VAPID_PUBLIC_KEY` in config.js is from a different key pair. If you regenerate keys, both phones must turn notifications off and on again. |
| Daily job returns 401 | The `x-cron-secret` header doesn't match `CRON_SECRET`. |
| Project got paused anyway | Supabase dashboard > the project > **Resume**. Then check cron-job.org is running. Her logs are safe either way, they live on her phone. |
| She changed phones | She signs in on the new phone and uses **You > Restore from a backup** with a backup file she saved. |

## Ideas for v2

- Patterns from her own logs (e.g. "cramps are usually worst on day 1")
- Comfort kit: heat pack and water reminders on period days, painkiller timer
- Days-left number on the app icon badge
