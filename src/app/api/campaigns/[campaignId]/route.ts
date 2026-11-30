import { getService } from "@/lib/server/container";
import { fail, handle, json } from "@/lib/server/http";

export const dynamic = "force-dynamic";
type P = { params: Promise<{ campaignId: string }> };

export const GET = handle(async (_req: Request, { params }: P) => {
  const { campaignId } = await params;
  const view = await getService().getCampaignView(campaignId);
  return view ? json(view) : fail(404, "NOT_FOUND", `Campaign ${campaignId} not found`);
});
