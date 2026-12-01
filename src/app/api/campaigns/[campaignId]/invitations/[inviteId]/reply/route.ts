import { getService } from "@/lib/server/container";
import { adminOnly, fail, handle, json, readJson } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type P = { params: Promise<{ campaignId: string; inviteId: string }> };

/**
 * POST — record a creator reply and let the rules engine act on it.
 * Body: { "body": "reply text", "messageId": "unique-id" }
 * Send the same messageId on retries: a repeated messageId is ignored (no duplicate emails).
 * Simulation mode only: optional "interpretation" {intent, requested_fee, reason, confidence} skips the reader.
 */
export const POST = handle(async (req: Request, { params }: P) => {
  const denied = adminOnly(req);
  if (denied) return denied;
  const { campaignId, inviteId } = await params;
  const b = await readJson(req);
  if (!b || typeof b.body !== "string") return fail(400, "BAD_REQUEST", 'JSON body must include "body" (the reply text).');
  if (b.messageId !== undefined && typeof b.messageId !== "string") return fail(400, "BAD_REQUEST", '"messageId" must be a string.');
  const res = await getService().handleReply(campaignId, inviteId, {
    body: b.body,
    messageId: b.messageId as string | undefined,
    interpretation: b.interpretation,
  });
  return json({ decision: res.decision, emails: res.emails, record: res.record });
});
