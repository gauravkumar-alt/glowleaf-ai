import { NextResponse } from "next/server";
import { loadConfig } from "@/lib/config";
import { getService } from "@/lib/server/container";

export const dynamic = "force-dynamic";

/**
 * GET /api/health — which integrations are live vs simulated. Never returns secrets.
 * GET /api/health?deep=1 — also checks the storage connection (use it after setting up Supabase).
 */
export async function GET(req: Request) {
  const c = loadConfig();
  const deep = new URL(req.url).searchParams.get("deep") === "1";
  const storage = deep ? await getService().storageHealth().catch((e: unknown) => ({ ok: false, detail: String(e) })) : undefined;
  return NextResponse.json(
    {
      ok: storage ? storage.ok : true,
      app: "glowleaf-ai",
      simulation: c.forceSimulation,
      integrations: { ai: c.ai.mode, email: c.email.mode, storage: c.storage.mode },
      ...(storage ? { storageCheck: storage } : {}),
    },
    { status: storage && !storage.ok ? 503 : 200 },
  );
}
