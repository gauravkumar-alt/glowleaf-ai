/** Builds the single CampaignService instance for this server process from config. */
import path from "node:path";
import { loadConfig, supabaseSecretKey } from "@/lib/config";
import { FallbackInterpreter, SimulatedInterpreter, SimulatedMailer, type ReplyInterpreter } from "./adapters";
import { ClaudeInterpreter } from "./claude-interpreter";
import { GeminiInterpreter } from "./gemini-interpreter";
import { parseAllowlist } from "./allowlist";
import { bareAddress, makeResendClient, ResendInbox, ResendMailer } from "./resend-email";
import { CampaignService } from "./service";
import { FileRepository } from "./store/file-store";
import { SupabaseRepository } from "./store/supabase-store";
import type { Repository } from "./store/types";

const KEY = Symbol.for("glowleaf.service");
const INBOX = Symbol.for("glowleaf.inbox");
type G = typeof globalThis & { [KEY]?: CampaignService; [INBOX]?: ResendInbox };

export function getService(): CampaignService {
  const g = globalThis as G;
  if (g[KEY]) return g[KEY];

  const config = loadConfig();
  const repo = makeRepository(config.storage.mode);
  const followUpWaitMs = followUpWait(process.env);

  // Live AI reader (Gemini or Claude) with the keyword reader as automatic backup.
  const primary: ReplyInterpreter | null =
    config.ai.provider === "gemini"
      ? new GeminiInterpreter({ apiKey: (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY)!.trim(), model: config.ai.model })
      : config.ai.provider === "claude"
        ? new ClaudeInterpreter({ apiKey: process.env.ANTHROPIC_API_KEY!.trim(), model: config.ai.model, effort: config.ai.effort })
        : null;
  const interpreter: ReplyInterpreter = primary ? new FallbackInterpreter(primary, new SimulatedInterpreter()) : new SimulatedInterpreter();

  const live = config.email.mode === "live";
  const resend = live ? makeResendClient(process.env.RESEND_API_KEY!.trim()) : null;
  const inbox = resend ? new ResendInbox(resend) : undefined;
  const mailer = resend
    ? new ResendMailer({
        client: resend,
        from: config.email.from!,
        replyTo: config.email.replyTo ?? undefined,
        allowlist: parseAllowlist(process.env.EMAIL_ALLOWLIST),
        redirectTo: config.email.redirectTo ?? undefined,
      })
    : new SimulatedMailer();
  g[INBOX] = inbox;

  const appUrl =
    process.env.APP_URL?.trim() || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : undefined);

  g[KEY] = new CampaignService(repo, mailer, interpreter, {
    appUrl,
    inbox,
    brandEmail: config.email.from ? bareAddress(config.email.from) : "partnerships@glowleaf.example.com",
    testInbox: live ? (config.email.redirectTo ?? undefined) : undefined,
    followUpWaitMs,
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

/** The Resend inbox (live mode only), used by the inbound webhook. */
export function getInbox(): ResendInbox | undefined {
  getService();
  return (globalThis as G)[INBOX];
}

export function isSimulation() {
  return loadConfig().forceSimulation;
}

/**
 * How long to wait for a reply before the one reminder (and again before NO_RESPONSE).
 * FOLLOW_UP_MINUTES wins, then FOLLOW_UP_HOURS; the default is 10 minutes so a campaign finishes
 * within a short live test. Set FOLLOW_UP_HOURS=72 for a real three-day wait.
 */
export function followUpWait(env: Record<string, string | undefined>): number {
  const minutes = Number(env.FOLLOW_UP_MINUTES);
  if (env.FOLLOW_UP_MINUTES && Number.isFinite(minutes) && minutes > 0) return minutes * 60_000;
  const hours = Number(env.FOLLOW_UP_HOURS);
  if (env.FOLLOW_UP_HOURS && Number.isFinite(hours) && hours > 0) return hours * 3_600_000;
  return 10 * 60_000;
}

let lastKick = 0;
/** Runs due work in the background at most once a minute per server instance (called when pages are opened). */
export async function kickDueWork(): Promise<void> {
  const now = Date.now();
  if (now - lastKick < 60_000) return;
  lastKick = now;
  await getService()
    .tick()
    .catch(() => undefined);
}
