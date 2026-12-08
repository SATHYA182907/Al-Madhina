# Running the POS online (Supabase + Vercel)

- **Supabase** holds the database, sends live updates (kitchen tickets, "food ready", table board) and keeps the nightly backups.
- **Vercel** serves the app and runs the server code.

Both have free plans. It takes about 15 minutes.

> **Keep the keys secret.** Never put them in the code, a chat or a screenshot. They go only into Vercel's Environment Variables, as described below.

## 1. Create the Supabase project

1. Sign in at <https://supabase.com> and click **New project**.
2. **Region:** the POS's Vercel server runs in **Tokyo** (`hnd1` in `vercel.json`), so choose **Northeast Asia (Tokyo)** to keep the server next to the database. If you choose another region, change `regions` in `vercel.json` to the matching Vercel region (Mumbai = `bom1`, Singapore = `sin1`).
3. Choose a strong **database password** and save it somewhere safe. You need it in step 2.
4. Wait a minute or two until the project is ready.

You do not need to create any tables. The POS creates them, with the starter menu, tables and staff, the first time it runs.

## 2. Copy four values from Supabase

| Name in Vercel | Where to find it in Supabase |
|---|---|
| `DATABASE_URL` | Click **Connect** at the top of the project → **Transaction pooler**. Copy the string (it ends in `:6543/postgres`) and replace `[YOUR-PASSWORD]` with the database password from step 1. |
| `SUPABASE_URL` | **Project Settings → Data API → Project URL** (looks like `https://abcdefgh.supabase.co`). |
| `SUPABASE_ANON_KEY` | **Project Settings → API Keys**: the **anon / public** key, or the **publishable** key. This one is safe to show in the browser. |
| `SUPABASE_SERVICE_ROLE_KEY` | Same page: the **service_role** key, or a **secret** key. This one is **secret**. |

Also make up one more value:

| Name in Vercel | Value |
|---|---|
| `CRON_SECRET` | Any long random text (30+ letters and numbers). It protects the nightly backup. |

## 3. Set up the Vercel project

In your Vercel project (the one at `al-madina-….vercel.app`):

1. **Settings → Build and Deployment**
   - **Root Directory:** **empty** (the repository root) is best, but `client` also works.
   - **Framework Preset:** **Other**.
   - Leave the build, output and install commands **empty**. They come from `vercel.json` in the repository.
2. **Settings → Environment Variables:** add the five values above (`DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET`) for **Production** (and Preview if you use preview links).
3. **Settings → Git:** check that the **Production Branch** is `claude/almadina-pos-v1`, or merge it into your production branch.
4. Open **Deployments** and **Redeploy** the latest deployment, so it picks up the variables.

## 4. First login

Open your Vercel link. You should see the staff list. If you see "Cannot reach the database", check `DATABASE_URL` (password, and the **Transaction pooler** string on port 6543).

Log in as **Owner** with PIN **1234**, then:
- **Settings → Staff:** **change every PIN right away.** The POS is now on the internet. Use **6-digit PINs**.
- **Settings → Restaurant & bill:** address, phone, GSTIN, GST rate.
- **Menu:** real prices.
- **Settings → Backups:** press **Back up now** once. It should say the backup was saved in Supabase Storage.

Open the same link on the waiters' phones and the kitchen screen. Bookmark it or use **Add to Home screen**. When the kitchen marks food ready, the waiter's phone should chime within a second or two.

## Backups

- Every night (around 3 am) Vercel runs the backup. It saves a full copy in Supabase **Storage → pos-backups** (a private bucket), and the last 30 days are kept.
- **Settings → Backups → Download a copy** saves a copy to your computer. Do this weekly and keep it in Google Drive.

**Restoring a backup** (replaces everything in the database):
On a computer with Node.js and this project (after `npm install`), run this with your `DATABASE_URL` and the backup file. It asks you to type `YES` first.

On Mac / Linux:
```bash
DATABASE_URL="postgresql://…:6543/postgres" npm run db:restore -- almadina-backup-2026-12-08.json.gz
```
On Windows (PowerShell):
```powershell
$env:DATABASE_URL="postgresql://…:6543/postgres"; npm run db:restore -- almadina-backup-2026-12-08.json.gz
```

## Good to know

- **Internet:** billing needs the internet. Keep a phone hotspot or a 4G router ready as a backup connection.
- **Free plans:**
  - Supabase pauses a free project after a week with no use. A shop open every day, plus the nightly backup, keeps it awake.
  - Vercel's free plan is meant for non-commercial use, so a business may be asked to move to Vercel Pro.
- **Security:** the POS turns on Supabase's Row Level Security for every table, so the public key that the screens use for live updates cannot read the data. Do not turn it off. Staff PINs lock out after repeated wrong attempts, with a longer wait each time.

## Problems

| What you see | Fix |
|---|---|
| Build log says `no such file or directory, open '/vercel/path0/client/client/package.json'` | **Root Directory** is set to `client`. Clear it (Settings → Build and Deployment), save, and redeploy. |
| Login page says "The POS server is not running at this address" | Same cause: Root Directory must be empty, and Framework Preset must be **Other**. |
| "Cannot reach the database" | `DATABASE_URL` is wrong or missing. Use the **Transaction pooler** string (port 6543) with the current password, then redeploy. |
| Kitchen screen does not update by itself (it still refreshes every 15 seconds) | `SUPABASE_URL` / `SUPABASE_ANON_KEY` / `SUPABASE_SERVICE_ROLE_KEY` are missing or wrong. Fix them, redeploy, then log out and back in on each device. |

## Moving back to one shop computer later

1. Download a backup (**Settings → Backups → Download a copy**).
2. Set up the shop computer as in [SHOP-SETUP.md](SHOP-SETUP.md), without `DATABASE_URL`. It then uses a database on that computer.
3. Run `npm run db:restore -- <the backup file>` there.
