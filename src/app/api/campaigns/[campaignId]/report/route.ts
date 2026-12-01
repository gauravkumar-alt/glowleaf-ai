import { getService } from "@/lib/server/container";
import { adminOnly, fail, handle, json } from "@/lib/server/http";

export const dynamic = "force-dynamic";
type P = { params: Promise<{ campaignId: string }> };

/**
 * GET — the final report: one line per invitation ("INV-001 | CONFIRMED | 12000"),
 * whether the campaign is complete, and the summary email's delivery status.
 */
export const GET = handle(async (_req: Request, { params }: P) => {
  const { campaignId } = await params;
  const report = await getService().getReport(campaignId);
  return report ? json(report) : fail(404, "NOT_FOUND", `Campaign ${campaignId} not found`);
});

/**
 * POST — send the summary now if every invitation is resolved. Idempotent: it is sent
 * automatically when the last invitation resolves, and never twice.
 * 200 = complete (sent or already sent) · 409 = invitations still open (nothing sent).
 */
export const POST = handle(async (req: Request, { params }: P) => {
  const denied = adminOnly(req);
  if (denied) return denied;
  const { campaignId } = await params;
  const report = await getService().sendReport(campaignId);
  if (!report.complete) {
    return json(
      { error: { code: "CAMPAIGN_INCOMPLETE", message: `${report.remaining.length} invitation(s) still open: ${report.remaining.join(", ")}. The summary is sent once all are resolved.` }, report },
      409,
    );
  }
  return json(report);
});
