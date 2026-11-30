import { getService } from "@/lib/server/container";
import { handle, json } from "@/lib/server/http";

export const dynamic = "force-dynamic";

/** GET /api/campaigns/current — the most recent campaign with all invitation records and stats. */
export const GET = handle(async () => json((await getService().getCampaignView()) ?? { campaign: null, records: [], stats: null }));
