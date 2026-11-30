# Glowleaf AI — Creator Negotiation Agent

Automates creator outreach for Glowleaf: **Upload → Validate → Email → AI understands → Rules decide → Track → Report**.

## Run locally

```bash
npm install
npm run dev        # http://localhost:3000
npm test           # automated tests
npm run typecheck
```

With no `.env.local`, everything runs in **simulation mode**: no real emails, no AI calls, data stored in a local file.

## Activating live integrations

Copy `.env.example` to `.env.local` and fill in values (see comments in that file). Set `SIMULATION_MODE=false` only after the credentials work.

| Integration | Needed for | Credentials |
|---|---|---|
| Claude API | Understanding creator replies | `ANTHROPIC_API_KEY` |
| Gmail | Sending real emails | `GMAIL_USER`, `GMAIL_APP_PASSWORD` |
| Supabase | Persistent storage on Vercel | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` |

`GET /api/health` shows which integrations are live.

## Layout

- `src/lib/domain` — framework-free business types and logic (validation, rules engine)
- `src/lib/config.ts` — decides live vs simulation per integration
- `src/app` — Next.js pages and API routes
- `tests/` — Vitest tests
