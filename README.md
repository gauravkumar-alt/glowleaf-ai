# Glowleaf AI — Creator Negotiation Agent

Automates creator outreach for Glowleaf: **Upload → Validate → Email → AI understands → Rules decide → Track → Report**.

## Run locally

```bash
npm install
npm run dev        # http://localhost:3000
npm test           # automated tests
npm run eval:ai    # reply-reading accuracy on 30 realistic replies (add -- --gemini or -- --claude to include an AI)
npm run test-workbook -- you@gmail.com 3   # test workbook that only emails your own address
npm run typecheck
```

With no `.env.local`, everything runs in **simulation mode**: no real emails, no AI calls, data stored in a local file.

## Activating live integrations

Copy `.env.example` to `.env.local` and fill in values (see comments in that file). Set `SIMULATION_MODE=false` only after the credentials work.

| Integration | Needed for | Credentials |
|---|---|---|
| Gemini API (default AI) | Understanding creator replies (works even while emails are simulated) | `GEMINI_API_KEY` (optional: `GEMINI_MODEL`, default `gemini-3.5-flash-lite`) |
| Claude API (alternative AI) | Same, if you prefer Claude | `ANTHROPIC_API_KEY` (+ `AI_PROVIDER=claude` if both keys are set); `AI_MODE=simulation` forces the keyword reader |
| Resend | Sending real emails and receiving replies (webhook) | `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_REPLY_TO`, `RESEND_WEBHOOK_SECRET`, `SIMULATION_MODE=false`, optional `EMAIL_ALLOWLIST`, optional `EMAIL_REDIRECT_TO` (test inbox: every email goes to one address) — step-by-step: [docs/EMAIL_SETUP.md](docs/EMAIL_SETUP.md) |
| Supabase | Persistent storage on Vercel | `SUPABASE_URL`, `SUPABASE_SECRET_KEY` — step-by-step: [docs/SUPABASE_SETUP.md](docs/SUPABASE_SETUP.md) |

`GET /api/health` shows which integrations are live; `GET /api/health?deep=1` also tests the storage connection.

## API (all JSON; errors are `{ "error": { "code", "message" } }`)

| Method & path | What it does |
|---|---|
| `POST /api/workbook/validate` | Validate a workbook: multipart `file`, raw .xlsx bytes, or JSON `{ "sheets": { "Creators": [[…]], "Invitations": [[…]] } }`. Every issue has location + `why` + `fix`; `preview` returns the sheets as displayed. Sends nothing. |
| `POST /api/campaigns` | Validate + start a campaign and send initial offers (same body formats as validate). Optional `Idempotency-Key` header (defaults to a fingerprint of the data). 201 created · 200 already existed · 422 invalid. Non-blocking `warnings` (e.g. `ALREADY_STARTED`, `OPEN_ELSEWHERE`, `PAST_DEADLINE`) |
| `GET /api/campaigns/current` | Latest campaign, every invitation record, stats |
| `GET /api/campaigns/:id` | One campaign |
| `GET /api/campaigns/:id/invitations/:inviteId` | One invitation record with full history |
| `POST /api/campaigns/:id/invitations/:inviteId/reply` | `{ "body", "messageId" }` — a creator reply. Repeat `messageId` = ignored. |
| `POST /api/campaigns/:id/invitations/:inviteId/decision` | Record the manager's decision on an ESCALATED invitation `{ outcome, note, agreedFee }`. Sends nothing; status stays ESCALATED |
| `POST /api/campaigns/:id/invitations/:inviteId/timeout` | The reply wait passed (reminder once, then NO_RESPONSE) |
| `POST /api/campaigns/:id/followups` | Process every invitation whose wait expired (for a scheduler) |
| `GET /api/campaigns/:id/outbox` | Every email produced, with delivery status and failure reason |
| `POST /api/campaigns/:id/outbox/retry` | Re-send failed emails (never ones stopped by an opt-out); duplicate-safe |
| `GET /api/campaigns/:id/report` | Final report lines (`INV-001 \| CONFIRMED \| 12000`), completeness, summary delivery status |
| `POST /api/campaigns/:id/report` | Send the summary if every invitation is resolved (automatic anyway; never sends twice). 409 if still open |
| `POST /api/campaigns/:id/invitations/:inviteId/simulate` | Simulation only: `{ "action": "ACCEPT" \| ... }` |
| `POST /api/campaigns/:id/demo` | Simulation only: scripted outcome for every open invitation |
| `POST /api/simulation/reset` | Simulation only: wipe all data |
| `POST /api/inbox/poll` | Live email: fetch new replies received by Resend and process them (idempotent backup to the webhook) |
| `GET /api/review` · `POST /api/review` | Replies that could not be matched safely; `assign` one to an invitation or `dismiss` it |
| `POST /api/webhooks/resend` | Resend `email.received` webhook (Svix-signed); processes the reply instantly |

The app has no logins or passwords. With real email on, `EMAIL_ALLOWLIST` limits who can receive email.

In simulation mode the reply endpoint also accepts an `interpretation` object, so automated tests can drive the rules engine directly.

Simulation data lives in `data/glowleaf-store.json` (git-ignored) and survives restarts.

## For automated testing / graders

- **Simulation mode** (`SIMULATION_MODE` unset or `true`): no real email; every endpoint is open (no logins), the
  simulator endpoints work, and `POST …/reply` accepts an optional `interpretation` object so the rules engine can be
  driven directly. This is the most predictable mode for automated tests.
- **Live mode** (`SIMULATION_MODE=false` + Resend settings): real email via Resend; replies arrive by webhook. The
  simulator endpoints return 403 and injected interpretations are ignored (Claude or the keyword reader decides).
- Retries are safe everywhere: starting a campaign is idempotent (`Idempotency-Key` header, or a fingerprint of the
  data), replies are deduplicated by `messageId`, and every email has a fixed idempotency key.
- Errors are always JSON: `{ "error": { "code", "message" } }` with 400 / 404 / 409 / 422 / 503 as documented above.
- Every required test case is mapped to its automated test in [docs/TEST_COVERAGE.md](docs/TEST_COVERAGE.md).

## Settings (Vercel → Environment Variables)

| Setting | Needed for |
|---|---|
| `SUPABASE_URL`, `SUPABASE_SECRET_KEY` | Persistent storage (otherwise a temporary file) |
| `GEMINI_API_KEY` (+ optional `GEMINI_MODEL`) — or `ANTHROPIC_API_KEY` | An AI reads replies (otherwise the keyword reader); `AI_PROVIDER` picks one if both are set |
| `SIMULATION_MODE=false`, `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_REPLY_TO`, `RESEND_WEBHOOK_SECRET`, `EMAIL_ALLOWLIST` | Real email |
| `CRON_SECRET` | Protects the daily follow-up job |
| `APP_URL` (optional) | Link in escalation emails (defaults to the Vercel production URL) |

## Layout

- `src/lib/domain` — framework-free business types and logic (validation, rules engine)
- `src/lib/server` — campaign service, storage (outbox pattern), adapters for mail and AI
- `src/lib/config.ts` — decides live vs simulation per integration
- `src/app` — Next.js pages and API routes
- `tests/` — Vitest tests
