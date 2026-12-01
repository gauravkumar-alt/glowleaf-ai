import { getService } from "@/lib/server/container";
import { handle, json } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * POST /api/inbox/poll — fetch replies received by Resend and process new ones for the current campaign.
 * Read-only on the mailbox and idempotent (each email is processed once), so it needs no password.
 */
export const POST = handle(async () => json(await getService().pollInbox()));
