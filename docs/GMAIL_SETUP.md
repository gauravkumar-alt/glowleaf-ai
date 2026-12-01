# Turning on real Gmail (≈10 minutes)

Glowleaf AI sends offers, counters, reminders, escalations and the summary from a Gmail account,
and reads creators' replies from the same inbox. It uses a Gmail **App Password** (not your normal password).

> Tip: use a dedicated account such as `glowleaf.partnerships@gmail.com`, not your personal inbox.

## 1. Create the App Password
1. Sign in to the Gmail account at <https://myaccount.google.com>.
2. **Security → 2-Step Verification** → turn it on (App Passwords require it).
3. Open <https://myaccount.google.com/apppasswords>, name it `glowleaf-ai`, click **Create**.
4. Copy the 16-character password shown (spaces don't matter). Google shows it only once.

## 2. Test safely first (emails only to yourself)
1. Build a test workbook whose creators are all your own inbox (Gmail "+" addresses):
   ```bash
   npm run test-workbook -- your.address@gmail.com 3
   ```
   → `data/glowleaf-test-campaign.xlsx` (git-ignored).
2. In Vercel → glowleaf-ai → Environment Variables (Production), add:

   | Key | Value |
   |---|---|
   | `GMAIL_USER` | the Gmail address |
   | `GMAIL_APP_PASSWORD` | the 16-character App Password |
   | `ADMIN_PASSWORD` | a password you choose (needed to start campaigns once real email is on) |
   | `EMAIL_ALLOWLIST` | your own address, e.g. `your.address@gmail.com` (blocks email to anyone else) |
   | `SIMULATION_MODE` | `false` |
3. Redeploy. The site now shows a green **LIVE EMAIL** banner.
4. Upload the test workbook → type the admin password → **Send 3 real emails**.
5. In Gmail you receive 3 offers (`[INV-001] …`). Reply to them as the creator ("Could you do 14k?", "I'd need exclusivity", …).
6. Click **Check inbox for replies** on the Overview. Each reply is read, decided by the rules, and answered by email.
7. When all are resolved, `your+manager@…` receives the **Creator outreach summary**.

## 3. Going live for real creators
Remove `EMAIL_ALLOWLIST` (or set it to your creators' domains), redeploy, and upload the real workbook.

## How replies are read
- Replies are matched by the `[INV-xxx]` in the subject (or by the email thread if the subject was edited) and
  must come from that invitation's creator address. Auto-replies, bounces and unrelated mail are ignored.
- The inbox is read when you click **Check inbox for replies**, and automatically once a day by Vercel's scheduled job.
  For faster automatic checks, have a free scheduler (e.g. cron-job.org) call `POST https://<your-site>/api/inbox/poll`
  every 10 minutes. It is read-only and safe to call repeatedly.
- The mailbox is never modified: nothing is deleted, moved or marked as read.

## Switching back to simulation
Set `SIMULATION_MODE` to `true` (or delete it) and redeploy.
