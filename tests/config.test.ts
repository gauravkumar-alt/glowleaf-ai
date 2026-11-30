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

  it("stays simulated when keys exist but SIMULATION_MODE is not false", () => {
    const c = loadConfig({ ANTHROPIC_API_KEY: "x", GMAIL_USER: "a@b.c", GMAIL_APP_PASSWORD: "p" });
    expect(c.ai.mode).toBe("simulation");
    expect(c.email.mode).toBe("simulation");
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
