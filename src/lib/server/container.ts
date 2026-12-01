/** Builds the single CampaignService instance for this server process from config. */
import path from "node:path";
import { loadConfig, supabaseSecretKey } from "@/lib/config";
import { FallbackInterpreter, SimulatedInterpreter, SimulatedMailer, type ReplyInterpreter } from "./adapters";
import { ClaudeInterpreter } from "./claude-interpreter";
import { CampaignService } from "./service";
import { FileRepository } from "./store/file-store";
import { SupabaseRepository } from "./store/supabase-store";
import type { Repository } from "./store/types";

const KEY = Symbol.for("glowleaf.service");
type G = typeof globalThis & { [KEY]?: CampaignService };

export function getService(): CampaignService {
  const g = globalThis as G;
  if (g[KEY]) return g[KEY];

  const config = loadConfig();
  const repo = makeRepository(config.storage.mode);
  const hours = Number(process.env.FOLLOW_UP_HOURS ?? 72);

  const interpreter: ReplyInterpreter =
    config.ai.mode === "live"
      ? new FallbackInterpreter(
          new ClaudeInterpreter({ apiKey: process.env.ANTHROPIC_API_KEY!.trim(), model: config.ai.model, effort: config.ai.effort }),
          new SimulatedInterpreter(),
        )
      : new SimulatedInterpreter();

  g[KEY] = new CampaignService(repo, new SimulatedMailer(), interpreter, {
    brandEmail: config.email.from ?? "partnerships@glowleaf.example.com",
    followUpWaitMs: (Number.isFinite(hours) && hours > 0 ? hours : 72) * 3_600_000,
    allowInjectedInterpretation: config.forceSimulation,
  });
  return g[KEY];
}

function makeRepository(mode: "supabase" | "local-file"): Repository {
  if (mode === "supabase") {
    return new SupabaseRepository(process.env.SUPABASE_URL!.trim(), supabaseSecretKey()!);
  }
  // Local file. On Vercel only /tmp is writable and it is wiped regularly — fine for a demo, use Supabase for real data.
  const dataDir = process.env.DATA_DIR || (process.env.VERCEL ? "/tmp/glowleaf" : path.join(process.cwd(), "data"));
  return new FileRepository(path.join(dataDir, "glowleaf-store.json"));
}

export function isSimulation() {
  return loadConfig().forceSimulation;
}
