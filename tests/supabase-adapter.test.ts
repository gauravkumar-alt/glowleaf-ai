import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { SupabaseRepository } from "@/lib/server/store/supabase-store";
import { ConflictError } from "@/lib/server/store/types";

/** Minimal stand-in for the Supabase client: every call resolves to the given error. */
function failingClient(error: { code: string; message: string }) {
  const result = Promise.resolve({ data: null, error });
  const chain: Record<string, unknown> = {};
  for (const m of ["select", "eq", "neq", "like", "order", "limit", "update", "delete", "upsert"]) chain[m] = () => chain;
  chain.maybeSingle = () => result;
  chain.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => result.then(res, rej);
  return { from: () => chain, rpc: () => result } as unknown as SupabaseClient;
}
const repo = (code: string, message = "boom") => new SupabaseRepository("http://x", "k", failingClient({ code, message }));

describe("Supabase adapter error handling", () => {
  it("maps unique violations and version conflicts to ConflictError (the service retries those)", async () => {
    await expect(repo("23505").createCampaign({} as never, [], [])).rejects.toBeInstanceOf(ConflictError);
    await expect(repo("GL409").saveRecord({} as never, 1, [])).rejects.toBeInstanceOf(ConflictError);
  });

  it("explains how to fix a missing schema", async () => {
    await expect(repo("PGRST205", "Could not find the table").getLatestCampaign()).rejects.toThrow(/Run supabase\/migrations\/0001_glowleaf_init\.sql/);
    await expect(repo("PGRST202", "Could not find the function").claimOutbox(1, 1000, new Date().toISOString())).rejects.toThrow(/SQL Editor/);
  });

  it("reports an unknown invitation as an error, not a conflict", async () => {
    const err = await repo("GL404", "invitation INV-9 not found").saveRecord({} as never, 1, []).catch((e) => e);
    expect(err).not.toBeInstanceOf(ConflictError);
    expect(String(err.message)).toMatch(/not found/);
  });

  it("health check reports the problem instead of throwing", async () => {
    const h = await repo("PGRST205", "Could not find the table").healthCheck();
    expect(h.ok).toBe(false);
    expect(h.detail).toMatch(/migrations/);
  });
});
