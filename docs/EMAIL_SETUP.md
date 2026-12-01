# Turning on real email with Resend (≈10 minutes)

Glowleaf AI sends offers, counters, reminders, escalations and the summary through **Resend**, and
receives creators' replies at a Resend receiving address. Each reply is processed the moment it
arrives (webhook); a **Check inbox for replies** button and a daily job are backups.

## 1. Resend account and API key
1. Sign up at <https://resend.com> (free plan: 100 emails/day, sent + received).
2. **API Keys → Create API Key** → name `glowleaf-ai`, permission **Full access** (it must read received emails) → copy the `re_…` key.

## 2. Receiving address (for replies)
Resend → **Emails → Receiving** → ⋯ → **Receiving address**. It looks like `anything@<id>.resend.app`.
Pick a name, e.g. `replies@<id>.resend.app`. No domain or DNS needed.

## 3. Webhook (instant reply processing)
Resend → **Webhooks → Add Webhook**
- Endpoint URL: `https://glowleaf-ai.vercel.app/api/webhooks/resend`
- Events: **email.received** only
- Save, then copy the **Signing Secret**.

## 4. Vercel → glowleaf-ai → Environment Variables (Production)
| Key | Value |
|---|---|
| `RESEND_API_KEY` | the `re_…` key |
| `EMAIL_FROM` | `Glowleaf Partnerships <onboarding@resend.dev>` |
| `EMAIL_REPLY_TO` | your receiving address, e.g. `replies@<id>.resend.app` |
| `RESEND_WEBHOOK_SECRET` | the webhook signing secret |
| `ADMIN_PASSWORD` | a password you choose (needed to start campaigns once real email is on) |
| `EMAIL_ALLOWLIST` | the email address you signed up to Resend with |
| `SIMULATION_MODE` | `false` |

Redeploy. The site shows a green **LIVE EMAIL** banner.

## 5. Test end to end (emails only to yourself)
> With the `onboarding@resend.dev` sender, Resend delivers **only to your own Resend account address**.
1. `npm run test-workbook -- your.resend.signup@email.com 3` → `data/glowleaf-test-campaign.xlsx`
   (every creator and the manager are your own address; replies are told apart by `[INV-xxx]` in the subject).
2. Upload it on the live site → enter the admin password → **Send 3 real emails**.
3. You receive 3 offers. Reply to each (e.g. "Could you do 14k?", "I'd need exclusivity", "Not interested").
   Replies go to the receiving address; the webhook processes them within seconds.
4. Refresh the Overview: statuses update, and confirmations / escalations arrive in your inbox.
   When all are resolved you receive the **Creator outreach summary**.

## 6. Emailing real creators
Resend requires your own verified domain to email anyone else:
Resend → **Domains → Add Domain** (e.g. `mail.yourdomain.com`), add the DNS records it shows, wait for **Verified**.
Then set `EMAIL_FROM` to e.g. `Glowleaf Partnerships <partnerships@mail.yourdomain.com>`, remove `EMAIL_ALLOWLIST`, redeploy.

## Notes
- Replies are matched by `[INV-xxx]` in the subject and must come from that invitation's creator address;
  auto-replies, bounces and unrelated mail are ignored. Each email is processed exactly once.
- Sends use Resend idempotency keys, so a retried send can never produce a second email.
- Switch back to simulation any time: set `SIMULATION_MODE=true` and redeploy.
