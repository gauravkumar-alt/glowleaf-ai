/** Builds the single CampaignService instance for this server process from config. */
import path from "node:path";
import { loadConfig } from "@/lib/config";
import { SimulatedInterpreter, SimulatedMailer } from "./adapters";
import { CampaignService } from "./service";
import { FileRepository } from "./store/file-store";

const KEY = Symbol.for("glowleaf.service");
type G = typeof globalThis & { [KEY]?: CampaignService };

export function getService(): CampaignService {
  const g = globalThis as G;
  if (g[KEY]) return g[KEY];

  const config = loadConfig();
  const dataDir = process.env.DATA_DIR || path.join(process.cwd(), "data");
  const repo = new FileRepository(path.join(dataDir, "glowleaf-store.json"));
  const hours = Number(process.env.FOLLOW_UP_HOURS ?? 72);

  g[KEY] = new CampaignService(repo, new SimulatedMailer(), new SimulatedInterpreter(), {
    brandEmail: config.email.from ?? "partnerships@glowleaf.example.com",
    followUpWaitMs: (Number.isFinite(hours) && hours > 0 ? hours : 72) * 3_600_000,
    allowInjectedInterpretation: config.forceSimulation,
  });
  return g[KEY];
}

export function isSimulation() {
  return loadConfig().forceSimulation;
}
