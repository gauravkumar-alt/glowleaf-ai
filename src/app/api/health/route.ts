import { NextResponse } from "next/server";
import { loadConfig } from "@/lib/config";

export const dynamic = "force-dynamic";

/** GET /api/health — reports which integrations are live vs simulated. Never returns secrets. */
export function GET() {
  const c = loadConfig();
  return NextResponse.json({
    ok: true,
    app: "glowleaf-ai",
    simulation: c.forceSimulation,
    integrations: { ai: c.ai.mode, email: c.email.mode, storage: c.storage.mode },
  });
}
