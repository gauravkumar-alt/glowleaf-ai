import { getService } from "@/lib/server/container";
import { fail, handle, json } from "@/lib/server/http";

export const dynamic = "force-dynamic";

/**
 * Daily scheduled job (see vercel.json → crons): reads new replies from the inbox, sends the one reminder / marks NO_RESPONSE for
 * invitations whose reply wait has passed, and retries any unsent emails. Idempotent.
 * If CRON_SECRET is set (recommended in production), Vercel sends it as a Bearer token and
 * anyone else is refused.
 */
export const GET = handle(async (req: Request) => {
  const secret = process.env.CRON_SECRET?.trim();
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) {
    return fail(401, "UNAUTHORIZED", "Missing or wrong cron secret.");
  }
  const svc = getService();
  const inbox = await svc.pollInbox().catch((e: unknown) => ({ error: e instanceof Error ? e.message : String(e) }));
  const followUps = await svc.runDueFollowUps();
  const delivery = await svc.dispatchOutbox();
  return json({ ok: true, inbox, followUps, delivery });
});
