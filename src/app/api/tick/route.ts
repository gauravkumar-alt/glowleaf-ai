import { getService } from "@/lib/server/container";
import { handle, json } from "@/lib/server/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * GET/POST — runs everything that is due: new replies, the one reminder / NO_RESPONSE, waiting emails.
 * Public on purpose: it only does work whose time has come, so calling it early or often is harmless.
 * A GitHub Actions schedule calls it every 5 minutes (.github/workflows/tick.yml).
 */
const run = handle(async () => json({ ok: true, ...(await getService().tick()) }));
export const GET = run;
export const POST = run;
