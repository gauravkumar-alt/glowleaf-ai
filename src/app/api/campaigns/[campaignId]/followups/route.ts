import { getService } from "@/lib/server/container";
import { handle, json } from "@/lib/server/http";

export const dynamic = "force-dynamic";
type P = { params: Promise<{ campaignId: string }> };

/** POST — process every invitation whose reply wait has expired. Safe to call on a schedule. */
export const POST = handle(async (_req: Request, { params }: P) => {
  const { campaignId } = await params;
  return json(await getService().runDueFollowUps(campaignId));
});
