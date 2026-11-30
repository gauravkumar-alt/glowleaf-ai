# Setting up Supabase (≈5 minutes)

Supabase is a hosted Postgres database. Glowleaf AI stores campaigns, invitation records and the
email outbox there so tracking survives restarts and works on Vercel.
Until you finish these steps the app keeps using a local file (`data/glowleaf-store.json`).

## 1. Create the project
1. Go to <https://supabase.com> → **Start your project** → sign up (GitHub login is easiest).
2. **New project**
   - Name: `glowleaf-ai`
   - Database password: click **Generate a password** and save it somewhere safe (the app doesn't need it, but you may later).
   - Region: **South Asia (Mumbai)** — closest to Glowleaf.
   - Plan: Free.
3. Wait ~2 minutes for the project to finish setting up.

## 2. Create the tables
1. Left sidebar → **SQL Editor** → **New query**.
2. Open `supabase/migrations/0001_glowleaf_init.sql` from this project, copy **all** of it, paste it in.
3. Click **Run**. You should see "Success. No rows returned".
4. Optional check: left sidebar → **Table Editor** shows `glowleaf_campaigns`, `glowleaf_invitations`, `glowleaf_outbox`.

## 3. Copy two values into `.env.local`
Open `.env.local` in the project folder (it already exists; it is never committed to git).

| Setting | Where to find it in Supabase |
|---|---|
| `SUPABASE_URL` | **Project Settings → Data API → Project URL** (looks like `https://abcd1234.supabase.co`) |
| `SUPABASE_SECRET_KEY` | **Project Settings → API Keys → Secret keys** → copy the `sb_secret_…` key (create one if none is listed). On older projects use **Legacy API keys → service_role**. |

> ⚠️ The secret key gives full access to the database. Keep it only in `.env.local` (and later in Vercel's
> environment settings). Never paste it into chat, a screenshot, GitHub or browser code. Do **not** use the
> "publishable" / "anon" key — the app's tables are locked to it on purpose.

## 4. Restart and check
1. Stop the dev server and start it again (`npm run dev`) — env files are only read at startup.
2. Open <http://localhost:3000/api/health?deep=1>. You want:
   `"storage": "supabase"` and `"storageCheck": { "ok": true, "detail": "Supabase connected, schema present" }`.
3. The sidebar now shows **Storage · Supabase** in green.
4. Start a campaign (Simulator → *Start sample campaign*), then look at **Table Editor → glowleaf_invitations** in Supabase: 12 rows.

## Troubleshooting
| Message | Fix |
|---|---|
| `missing the Glowleaf tables/functions` | Step 2 wasn't run (or ran in a different project). Run the SQL again. |
| `Invalid API key` / 401 | Wrong key copied, or the publishable/anon key was used. Use the **secret** key. |
| `fetch failed` / ENOTFOUND | `SUPABASE_URL` has a typo, or the project is paused (free projects pause after a week of inactivity — click **Restore** in the dashboard). |
| Still says "Local file" | The dev server wasn't restarted, or a variable name is misspelled. |

## Optional: run the storage tests against Supabase
Use a **separate, empty** Supabase project for this (the tests create and delete data):
```bash
SUPABASE_TEST_URL=https://xxxx.supabase.co SUPABASE_TEST_SECRET_KEY=sb_secret_xxx npm run test:supabase
```
