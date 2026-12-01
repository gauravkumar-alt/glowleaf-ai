import { NextResponse } from "next/server";
import { loadConfig, supabaseKeyKind, supabaseSecretKey } from "@/lib/config";
import { getService } from "@/lib/server/container";

export const dynamic = "force-dynamic";

/**
 * GET /api/health — which integrations are live vs simulated. Never returns secrets.
 * GET /api/health?deep=1 — also checks the storage connection (use it after setting up Supabase).
 */
export async function GET(req: Request) {
  const c = loadConfig();
  const deep = new URL(req.url).searchParams.get("deep") === "1";
  let storage = deep ? await getService().storageHealth().catch((e: unknown) => ({ ok: false, detail: String(e) })) : undefined;
  if (storage && c.storage.mode === "supabase") {
    const kind = supabaseKeyKind(supabaseSecretKey());
    if (kind === "publishable" || kind === "anon-legacy") {
      storage = {
        ok: false,
        detail: `SUPABASE_SECRET_KEY holds the ${kind === "publishable" ? "publishable (sb_publishable_…)" : "anon"} key, which cannot write data. Use the secret key (sb_secret_…) from Supabase → Project Settings → API Keys.`,
      };
    }
  }
  return NextResponse.json(
    {
      ok: storage ? storage.ok : true,
      app: "glowleaf-ai",
      simulation: c.forceSimulation,
      integrations: { ai: c.ai.mode, aiProvider: c.ai.provider, aiModel: c.ai.mode === "live" ? c.ai.model : null, email: c.email.mode, storage: c.storage.mode },
      ...(storage ? { storageCheck: storage } : {}),
    },
    { status: storage && !storage.ok ? 503 : 200 },
  );
}
