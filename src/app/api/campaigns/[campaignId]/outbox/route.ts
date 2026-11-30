import { getService } from "@/lib/server/container";
import { handle, json } from "@/lib/server/http";

export const dynamic = "force-dynamic";
type P = { params: Promise<{ campaignId: string }> };

/** GET — every email produced for the campaign with delivery status. */
export const GET = handle(async (_req: Request, { params }: P) => {
  const { campaignId } = await params;
  return json({ outbox: await getService().listOutbox(campaignId) });
});
