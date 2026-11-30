import { getService } from "@/lib/server/container";
import { handle, json } from "@/lib/server/http";

export const dynamic = "force-dynamic";
type P = { params: Promise<{ campaignId: string; inviteId: string }> };

/** POST — the reply wait period passed for this invitation (reminder once, then NO_RESPONSE). */
export const POST = handle(async (_req: Request, { params }: P) => {
  const { campaignId, inviteId } = await params;
  const res = await getService().handleTimeout(campaignId, inviteId);
  return json({ decision: res.decision, emails: res.emails, record: res.record });
});
