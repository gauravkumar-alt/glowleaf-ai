import { getService } from "@/lib/server/container";
import { fail, handle, json, readJson } from "@/lib/server/http";

export const dynamic = "force-dynamic";
type P = { params: Promise<{ campaignId: string; inviteId: string }> };
const OUTCOMES = ["APPROVED", "REJECTED", "OTHER"] as const;

/**
 * POST — record the brand manager's decision on an ESCALATED invitation.
 * Body: { "outcome": "APPROVED" | "REJECTED" | "OTHER", "note": "…", "agreedFee": 15000 | null }
 * Informational only: no email is sent and the invitation stays ESCALATED (summary unchanged).
 */
export const POST = handle(async (req: Request, { params }: P) => {
  const { campaignId, inviteId } = await params;
  const b = await readJson(req);
  const outcome = b?.outcome as (typeof OUTCOMES)[number];
  if (!OUTCOMES.includes(outcome)) return fail(400, "BAD_REQUEST", `"outcome" must be one of ${OUTCOMES.join(", ")}.`);
  const note = typeof b?.note === "string" ? b.note : "";
  if (note.length > 2000) return fail(400, "BAD_REQUEST", '"note" must be at most 2000 characters.');
  const fee = b?.agreedFee;
  if (fee !== undefined && fee !== null && (typeof fee !== "number" || !Number.isFinite(fee) || fee <= 0)) {
    return fail(400, "BAD_REQUEST", '"agreedFee" must be a positive number or null.');
  }
  const res = await getService().recordEscalationDecision(campaignId, inviteId, { outcome, note, agreedFee: (fee as number | null | undefined) ?? null });
  if (res.decision.rule === "IGNORED_NOT_ESCALATED") return fail(409, "NOT_ESCALATED", res.decision.summary);
  return json({ decision: res.decision, record: res.record });
});
