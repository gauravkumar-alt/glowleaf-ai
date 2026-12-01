import { getService } from "@/lib/server/container";
import { fail, handle, json } from "@/lib/server/http";
import { readWorkbookInput } from "@/lib/server/workbook-input";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/campaigns — validate and start a campaign (sends initial offers).
 * Body: multipart "file" (.xlsx), raw .xlsx bytes, or JSON { "sheets": {...} } (edited rows).
 * Optional header "Idempotency-Key"; defaults to a hash of the workbook bytes, so retrying the same
 * request never creates a second campaign or re-sends emails.
 * 201 created · 200 already existed · 422 workbook invalid (nothing sent) · 400 bad request.
 * Non-blocking warnings (e.g. ALREADY_STARTED, OPEN_ELSEWHERE, PAST_DEADLINE) are returned in `warnings`.
 */
export const POST = handle(async (req: Request) => {
  const input = await readWorkbookInput(req);
  if ("error" in input) return fail(400, input.error.code, input.error.message);
  const res = await getService().startCampaign(input.data, req.headers.get("idempotency-key") ?? undefined);
  if (!res.ok) {
    return json({ error: { code: "INVALID_WORKBOOK", message: "Workbook failed validation. No emails were sent." }, validation: { errors: res.validation.errors, warnings: res.validation.warnings } }, 422);
  }
  const view = await getService().getCampaignView(res.campaign.id);
  return json({ created: res.created, warnings: res.warnings, ...view }, res.created ? 201 : 200);
});
