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
  email: { mode: IntegrationMode; from: string | null; replyTo: string | null };
  storage: { mode: "supabase" | "local-file" };
}

type Env = Record<string, string | undefined>;

const has = (v: string | undefined) => typeof v === "string" && v.trim().length > 0;

/** Supabase now calls the server key a "secret key" (sb_secret_…); older projects call it "service_role". Accept either name. */
export function supabaseSecretKey(env: Env = process.env): string | null {
  const v = env.SUPABASE_SECRET_KEY?.trim() || env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return v ? v : null;
}

export type SupabaseKeyKind = "secret" | "publishable" | "anon-legacy" | "service-role-legacy" | "unknown";

/** Identifies which Supabase key was supplied (by prefix / JWT role claim) without revealing it. */
export function supabaseKeyKind(key: string | null): SupabaseKeyKind {
  if (!key) return "unknown";
  if (key.startsWith("sb_secret_")) return "secret";
  if (key.startsWith("sb_publishable_")) return "publishable";
  if (key.startsWith("eyJ")) {
    try {
      const role = JSON.parse(Buffer.from(key.split(".")[1] ?? "", "base64url").toString("utf8")).role;
      if (role === "service_role") return "service-role-legacy";
      if (role === "anon") return "anon-legacy";
    } catch {
      /* not a JWT */
    }
  }
  return "unknown";
}

export function loadConfig(env: Env = process.env): AppConfig {
  const forceSimulation = (env.SIMULATION_MODE ?? "true").toLowerCase() !== "false";

  // Claude reads replies whenever a key is set (even while emails are simulated), unless AI_MODE=simulation
  // forces the deterministic keyword reader (useful for repeatable automated tests).
  const aiLive = has(env.ANTHROPIC_API_KEY) && (env.AI_MODE ?? "").trim().toLowerCase() !== "simulation";
  // Real email (Resend) only when simulation is explicitly off AND sending is configured.
  const emailLive = !forceSimulation && has(env.RESEND_API_KEY) && has(env.EMAIL_FROM);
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
      from: has(env.EMAIL_FROM) ? env.EMAIL_FROM!.trim() : null,
      replyTo: has(env.EMAIL_REPLY_TO) ? env.EMAIL_REPLY_TO!.trim() : null,
    },
    storage: { mode: supabase ? "supabase" : "local-file" },
  };
}
