import { getService } from "@/lib/server/container";
import { handle, json, simulationOnly } from "@/lib/server/http";

export const dynamic = "force-dynamic";
type P = { params: Promise<{ campaignId: string }> };

/** POST — simulation only: plays a scripted outcome for every open invitation. */
export const POST = handle(async (_req: Request, { params }: P) => {
  const blocked = simulationOnly();
  if (blocked) return blocked;
  const { campaignId } = await params;
  const res = await getService().runDemo(campaignId);
  return json({ ...res, ...(await getService().getCampaignView(campaignId)) });
});
