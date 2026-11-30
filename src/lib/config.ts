/**
 * Runtime configuration. Each integration runs in "live" mode only when its
 * credentials are present; otherwise it falls back to simulation so the app
 * always works end to end without any accounts.
 */

export type IntegrationMode = "live" | "simulation";

export interface AppConfig {
  /** Global switch. When true, every integration is simulated regardless of keys. */
  forceSimulation: boolean;
  ai: { mode: IntegrationMode; model: string };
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

  const aiLive = !forceSimulation && has(env.ANTHROPIC_API_KEY);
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
    },
    email: {
      mode: emailLive ? "live" : "simulation",
      from: has(env.GMAIL_USER) ? env.GMAIL_USER!.trim() : null,
    },
    storage: { mode: supabase ? "supabase" : "local-file" },
  };
}
