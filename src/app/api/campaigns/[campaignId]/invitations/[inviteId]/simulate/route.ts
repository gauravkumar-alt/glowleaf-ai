import { SIM_ACTIONS, type SimAction } from "@/lib/domain/sim-scenarios";
import { getService } from "@/lib/server/container";
import { fail, handle, json, readJson, simulationOnly } from "@/lib/server/http";

export const dynamic = "force-dynamic";
type P = { params: Promise<{ campaignId: string; inviteId: string }> };

/** POST { "action": "ACCEPT" | ... } — simulation only: plays a realistic creator reply. */
export const POST = handle(async (req: Request, { params }: P) => {
  const blocked = simulationOnly();
  if (blocked) return blocked;
  const { campaignId, inviteId } = await params;
  const b = await readJson(req);
  const action = b?.action as SimAction | undefined;
  if (!action || !SIM_ACTIONS.some((a) => a.action === action)) {
    return fail(400, "BAD_REQUEST", `"action" must be one of: ${SIM_ACTIONS.map((a) => a.action).join(", ")}`);
  }
  const res = await getService().simulate(campaignId, inviteId, action);
  return json({ decision: res.decision, emails: res.emails, record: res.record });
});
