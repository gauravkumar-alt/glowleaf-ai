import { getService } from "@/lib/server/container";
import { fail, handle, json } from "@/lib/server/http";

export const dynamic = "force-dynamic";
type P = { params: Promise<{ campaignId: string; inviteId: string }> };

export const GET = handle(async (_req: Request, { params }: P) => {
  const { campaignId, inviteId } = await params;
  const record = await getService().getRecord(campaignId, inviteId);
  return record ? json({ record }) : fail(404, "NOT_FOUND", `Invitation ${inviteId} not found`);
});
