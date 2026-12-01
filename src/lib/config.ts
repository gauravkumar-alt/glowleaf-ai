/**
 * Runtime configuration. Each integration runs in "live" mode only when its
 * credentials are present; otherwise it falls back to simulation so the app
 * always works end to end without any accounts.
 */

export type IntegrationMode = "live" | "simulation";

export interface AppConfig {
  /** When true (default), no real emails are sent and simulator endpoints are enabled. */
  forceSimulation: boolean;
  ai: { mode: IntegrationMode; model: string; effort: "low" | "medium" | "high" | "xhigh" | "max" };
  email: { mode: IntegrationMode; from: string | null };
  storage: { mode: "supabase" | "local-file" };
}

type Env = Record<string, string | undefined>;

const has = (v: string | undefined) => typeof v === "string" && v.trim().length > 0;

/** Supabase now calls the server key a "secret key" (sb_secret_…); older projects call it "service_role". Accept either name. */
export function supabaseSecretKey(env: Env = process.env): string | null {
  const v = env.SUPABASE_SECRET_KEY?.trim() || env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return v ? v : null;
}

export function loadConfig(env: Env = process.env): AppConfig {
  const forceSimulation = (env.SIMULATION_MODE ?? "true").toLowerCase() !== "false";

  // Claude reads replies whenever a key is set (even while emails are simulated), unless AI_MODE=simulation
  // forces the deterministic keyword reader (useful for repeatable automated tests).
  const aiLive = has(env.ANTHROPIC_API_KEY) && (env.AI_MODE ?? "").trim().toLowerCase() !== "simulation";
  const emailLive =
    !forceSimulation &&
    has(env.GMAIL_USER) &&
    has(env.GMAIL_APP_PASSWORD);
  const supabaseKey = supabaseSecretKey(env);
  const supabase = has(env.SUPABASE_URL) && supabaseKey !== null;

  return {
    forceSimulation,
    ai: {
      mode: aiLive ? "live" : "simulation",
      model: env.ANTHROPIC_MODEL?.trim() || "claude-opus-5-5",
      effort: (["low", "medium", "high", "xhigh", "max"] as const).find((e) => e === env.ANTHROPIC_EFFORT?.trim()) ?? "low",
    },
    email: {
      mode: emailLive ? "live" : "simulation",
      from: has(env.GMAIL_USER) ? env.GMAIL_USER!.trim() : null,
    },
    storage: { mode: supabase ? "supabase" : "local-file" },
  };
}
