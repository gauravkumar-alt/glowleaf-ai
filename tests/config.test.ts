import { describe, expect, it } from "vitest";
import { loadConfig } from "@/lib/config";
import { TERMINAL_STATUSES } from "@/lib/domain/types";

describe("loadConfig", () => {
  it("defaults to full simulation with no env vars", () => {
    const c = loadConfig({});
    expect(c.forceSimulation).toBe(true);
    expect(c.ai.mode).toBe("simulation");
    expect(c.email.mode).toBe("simulation");
    expect(c.storage.mode).toBe("local-file");
  });

  it("keeps emails simulated until SIMULATION_MODE=false, but lets Claude read replies as soon as a key exists", () => {
    const c = loadConfig({ ANTHROPIC_API_KEY: "x", GMAIL_USER: "a@b.c", GMAIL_APP_PASSWORD: "p" });
    expect(c.email.mode).toBe("simulation");
    expect(c.ai.mode).toBe("live");
    expect(c.ai.effort).toBe("low");
  });

  it("AI_MODE=simulation forces the keyword reader even with a key", () => {
    expect(loadConfig({ ANTHROPIC_API_KEY: "x", AI_MODE: "simulation" }).ai.mode).toBe("simulation");
  });

  it("accepts a valid ANTHROPIC_EFFORT and ignores invalid ones", () => {
    expect(loadConfig({ ANTHROPIC_EFFORT: "high" }).ai.effort).toBe("high");
    expect(loadConfig({ ANTHROPIC_EFFORT: "turbo" }).ai.effort).toBe("low");
  });

  it("goes live per integration only when its credentials are present", () => {
    const c = loadConfig({ SIMULATION_MODE: "false", ANTHROPIC_API_KEY: "x" });
    expect(c.ai.mode).toBe("live");
    expect(c.email.mode).toBe("simulation");
  });

  it("uses Supabase storage only with both URL and key", () => {
    expect(loadConfig({ SUPABASE_URL: "u" }).storage.mode).toBe("local-file");
    expect(loadConfig({ SUPABASE_URL: "u", SUPABASE_SERVICE_ROLE_KEY: "k" }).storage.mode).toBe("supabase");
  });
});

describe("domain constants", () => {
  it("treats PENDING and NEGOTIATING as the only non-terminal statuses", () => {
    expect(TERMINAL_STATUSES).not.toContain("PENDING");
    expect(TERMINAL_STATUSES).not.toContain("NEGOTIATING");
    expect(TERMINAL_STATUSES).toHaveLength(4);
  });
});

describe("supabase key names", () => {
  it("accepts the new SUPABASE_SECRET_KEY name as well as SUPABASE_SERVICE_ROLE_KEY", () => {
    expect(loadConfig({ SUPABASE_URL: "u", SUPABASE_SECRET_KEY: "sb_secret_x" }).storage.mode).toBe("supabase");
    expect(loadConfig({ SUPABASE_URL: "u", SUPABASE_SECRET_KEY: "  " }).storage.mode).toBe("local-file");
  });
});

describe("supabaseKeyKind", () => {
  const jwt = (role: string) => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ role })).toString("base64url")}.sig`;
  it("tells secret keys from publishable / anon keys without needing the value", async () => {
    const { supabaseKeyKind } = await import("@/lib/config");
    expect(supabaseKeyKind("sb_secret_abc")).toBe("secret");
    expect(supabaseKeyKind("sb_publishable_abc")).toBe("publishable");
    expect(supabaseKeyKind(jwt("service_role"))).toBe("service-role-legacy");
    expect(supabaseKeyKind(jwt("anon"))).toBe("anon-legacy");
    expect(supabaseKeyKind("garbage")).toBe("unknown");
    expect(supabaseKeyKind(null)).toBe("unknown");
  });
});
