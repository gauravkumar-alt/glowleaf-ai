import { MAX_FILE_BYTES } from "@/lib/domain/workbook";
import { getService } from "@/lib/server/container";
import { adminOnly, fail, handle, json } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/campaigns — validate the workbook and start the campaign (sends initial offers).
 * multipart/form-data field "file". Optional header "Idempotency-Key"; defaults to a hash of the file,
 * so retrying the same request never creates a second campaign or re-sends emails.
 * 201 created · 200 already existed · 422 workbook invalid (nothing sent) · 400 bad request
 */
export const POST = handle(async (req: Request) => {
  const denied = adminOnly(req);
  if (denied) return denied;
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof Blob)) return fail(400, "NO_FILE", 'Send the workbook as multipart/form-data in a field named "file".');
  if (file.size > MAX_FILE_BYTES) return fail(400, "FILE_TOO_LARGE", "File is larger than 5 MB.");

  const res = await getService().startCampaign(new Uint8Array(await file.arrayBuffer()), req.headers.get("idempotency-key") ?? undefined);
  if (!res.ok) {
    return json({ error: { code: "INVALID_WORKBOOK", message: "Workbook failed validation. No emails were sent." }, validation: { errors: res.validation.errors, warnings: res.validation.warnings } }, 422);
  }
  const view = await getService().getCampaignView(res.campaign.id);
  return json({ created: res.created, ...view }, res.created ? 201 : 200);
});
