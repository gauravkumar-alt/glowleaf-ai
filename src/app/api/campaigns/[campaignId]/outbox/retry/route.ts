import { getService } from "@/lib/server/container";
import { handle, json } from "@/lib/server/http";

export const dynamic = "force-dynamic";
type P = { params: Promise<{ campaignId: string }> };

/**
 * POST — re-send emails that failed (e.g. after a provider outage or an allowlist fix).
 * Emails stopped because the creator opted out are never re-sent. Idempotent.
 */
export const POST = handle(async (_req: Request, { params }: P) => {
  const { campaignId } = await params;
  return json(await getService().retryFailedEmails(campaignId));
});
