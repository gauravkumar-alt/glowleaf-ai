import { getService } from "@/lib/server/container";
import { handle, json } from "@/lib/server/http";

export const dynamic = "force-dynamic";

/** GET — every email sent or received, newest first (Email activity page and notifications). */
export const GET = handle(async () => json({ emails: await getService().emailActivity() }));
