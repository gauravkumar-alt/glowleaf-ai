import { getService } from "@/lib/server/container";
import { handle, json } from "@/lib/server/http";

export const dynamic = "force-dynamic";

/** POST — adds the finished sample campaign to the agent (no email is sent). Safe to call repeatedly. */
export const POST = handle(async () => json(await getService().loadSampleCampaign()));
