import { getService } from "@/lib/server/container";
import { fail, handle, json, readJson } from "@/lib/server/http";

export const dynamic = "force-dynamic";

/** GET /api/review — received emails that could not be matched safely and wait for a decision. */
export const GET = handle(async () => json({ items: await getService().listReviewItems() }));

/**
 * POST /api/review
 *   { "action": "assign", "itemId": "<message-id>", "campaignId": "CMP-…", "inviteId": "INV-004" }
 *     → processed as that creator's reply (rules engine decides as usual)
 *   { "action": "dismiss", "itemId": "<message-id>" }
 */
export const POST = handle(async (req: Request) => {
  const b = await readJson(req);
  const itemId = typeof b?.itemId === "string" ? b.itemId : "";
  if (!itemId) return fail(400, "BAD_REQUEST", '"itemId" is required.');
  if (b?.action === "dismiss") return json(await getService().dismissReviewItem(itemId));
  if (b?.action === "assign") {
    if (typeof b.campaignId !== "string" || typeof b.inviteId !== "string") return fail(400, "BAD_REQUEST", '"campaignId" and "inviteId" are required to assign.');
    const res = await getService().assignReviewItem(itemId, { campaignId: b.campaignId, inviteId: b.inviteId });
    return json({ decision: res.decision, record: res.record });
  }
  return fail(400, "BAD_REQUEST", '"action" must be "assign" or "dismiss".');
});
