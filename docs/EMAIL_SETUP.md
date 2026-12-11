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
| `EMAIL_ALLOWLIST` | the email address you signed up to Resend with (the app has no logins, so this is what limits who can be emailed) |
| `SIMULATION_MODE` | `false` |

Redeploy. The site shows a green **LIVE EMAIL** banner.

## 5. Test end to end (emails only to yourself)
> With the `onboarding@resend.dev` sender, Resend delivers **only to your own Resend account address**.
1. `npm run test-workbook -- your.resend.signup@email.com 3` → `data/glowleaf-test-campaign.xlsx`
   (every creator and the manager are your own address; replies are told apart by `[INV-xxx]` in the subject).
2. Upload it on the live site → **Send 3 real emails**.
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


## Test inbox mode (no domain needed)

With the `onboarding@resend.dev` sender, Resend only delivers to your own address. To still run the
whole flow for real, set:

| Variable | Value |
|---|---|
| `EMAIL_REDIRECT_TO` | your Resend sign-up address |

Every email (offers, counters, reminders, escalations, the summary) is then delivered to that inbox.
The subject is unchanged, and the first line of the body says who the email was really for. Reply
normally: a reply from the test inbox to an invitation's own reply address (or in its thread) is
treated as that creator's reply. A reply that only mentions an `[INV-ID]` in the subject still goes
to the review queue, because one inbox speaks for every creator. Remove the variable once you send
from a verified domain.
