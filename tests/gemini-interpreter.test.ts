/** Gemini reader tests with a fake client: no network, no API key, no cost. */
import { ApiError } from "@google/genai";
import { describe, expect, it, vi } from "vitest";
import { loadConfig } from "@/lib/config";
import { createRecord, step } from "@/lib/domain/engine";
import { normaliseInterpretation } from "@/lib/domain/interpretation";
import { buildWorkbookBytes, sampleSheets } from "@/lib/domain/sample-workbook";
import type { InvitationRecord } from "@/lib/domain/types";
import { FallbackInterpreter, SimulatedInterpreter, SimulatedMailer } from "@/lib/server/adapters";
import { DEFAULT_GEMINI_MODEL, GeminiInterpreter, type GeminiClient } from "@/lib/server/gemini-interpreter";
import { INTERPRETATION_JSON_SCHEMA, SYSTEM_PROMPT } from "@/lib/server/reply-prompt";
import { CampaignService } from "@/lib/server/service";
import { MemoryRepository } from "@/lib/server/store/memory-store";

type Resp = { text?: string; candidates?: { finishReason?: string }[]; promptFeedback?: { blockReason?: string } };
function fake(respond: (p: Record<string, unknown>) => Resp | Promise<Resp>) {
  const generateContent = vi.fn(async (p: Record<string, unknown>) => respond(p));
  return { client: { models: { generateContent } } as unknown as GeminiClient, generateContent };
}
const ok = (obj: unknown): Resp => ({ text: JSON.stringify(obj), candidates: [{ finishReason: "STOP" }] });

function record(): InvitationRecord {
  const creator = { creatorId: "CR-1", name: "Aanya Mehra", email: "a@example.com", niche: "Skincare", standardFee: 12000, maxFee: 15000 };
  const inv = { inviteId: "INV-001", creatorId: "CR-1", campaign: "Monsoon Glow 2027", product: "Serum", deliverables: "1 Reel", postingDeadline: "2027-01-15", managerEmail: "m@glowleaf.example.com" };
  return step(createRecord("C", creator, inv, "2027-01-01T00:00:00Z"), { type: "START" }, { now: "2027-01-01T00:00:00Z", brandEmail: "b@x.com" }).record;
}

describe("GeminiInterpreter request", () => {
  it("asks for strict JSON with the shared schema and instructions, minimal thinking, default model", async () => {
    const { client, generateContent } = fake(() => ok({ intent: "ACCEPT", requested_fee: null, reason: "yes", confidence: 0.95 }));
    await new GeminiInterpreter({ client }).interpret("Yes, count me in!", record());
    const p = generateContent.mock.calls[0][0] as { model: string; contents: string; config: Record<string, unknown> };
    expect(p.model).toBe(DEFAULT_GEMINI_MODEL);
    expect(p.model).toBe("gemini-3.5-flash-lite");
    expect(p.config).toMatchObject({
      systemInstruction: SYSTEM_PROMPT,
      responseMimeType: "application/json",
      responseJsonSchema: INTERPRETATION_JSON_SCHEMA,
      thinkingConfig: { thinkingLevel: "MINIMAL" },
    });
    expect(p.contents).toContain("<creator_reply>");
    expect(p.contents).toContain("₹12,000"); // current offer
    expect(p.contents).not.toMatch(/15,?000/); // never the approved maximum
  });

  it("uses a configured model", async () => {
    const { client, generateContent } = fake(() => ok({ intent: "UNCLEAR", requested_fee: null, reason: "", confidence: 0.8 }));
    await new GeminiInterpreter({ client, model: "gemini-3.6-flash" }).interpret("hmm", record());
    expect((generateContent.mock.calls[0][0] as { model: string }).model).toBe("gemini-3.6-flash");
  });
});

describe("GeminiInterpreter response handling", () => {
  const read = (resp: Resp) => new GeminiInterpreter({ client: fake(() => resp).client }).interpret("x", record());

  it("returns parsed JSON that passes validation", async () => {
    const out = await read(ok({ intent: "COUNTEROFFER", requested_fee: 14000, reason: "asks 14k", confidence: 0.9 }));
    expect(normaliseInterpretation(out)).toMatchObject({ intent: "COUNTEROFFER", requested_fee: 14000 });
  });

  it.each([
    ["a blocked prompt", { promptFeedback: { blockReason: "SAFETY" } }, /declined/],
    ["a safety-filtered answer", { text: "", candidates: [{ finishReason: "SAFETY" }] }, /declined/],
    ["a cut-off answer", { text: '{"intent":', candidates: [{ finishReason: "MAX_TOKENS" }] }, /cut off/],
    ["an empty answer", { text: "", candidates: [{ finishReason: "STOP" }] }, /empty/],
    ["non-JSON text", { text: "ACCEPT", candidates: [{ finishReason: "STOP" }] }, /valid JSON/],
  ])("throws a clear error on %s", async (_n, resp, msg) => {
    await expect(read(resp as Resp)).rejects.toThrow(msg);
  });

  it.each([
    [403, /API key/],
    [401, /API key/],
    [429, /rate limit/],
    [402, /balance/],
    [500, /Gemini API error 500/],
  ])("maps HTTP %i errors to readable messages", async (status, msg) => {
    const { client } = fake(() => {
      throw new ApiError({ message: "boom", status });
    });
    await expect(new GeminiInterpreter({ client }).interpret("x", record())).rejects.toThrow(msg);
  });

  it("falls back to the keyword reader if Gemini fails", async () => {
    const { client } = fake(() => ({ promptFeedback: { blockReason: "OTHER" } }));
    const f = new FallbackInterpreter(new GeminiInterpreter({ client }), new SimulatedInterpreter(), () => {});
    const out = (await f.interpret("My rate is ₹14,000", record())) as { intent: string; reason: string };
    expect(out.intent).toBe("COUNTEROFFER");
    expect(out.reason).toMatch(/^\[keyword fallback: Gemini declined/);
  });
});

describe("Gemini inside the full workflow", () => {
  async function serviceWith(answer: unknown) {
    const { client } = fake(() => ok(answer));
    const svc = new CampaignService(new MemoryRepository(), new SimulatedMailer(), new GeminiInterpreter({ client }), {
      brandEmail: "b@x.com",
      followUpWaitMs: 1,
      allowInjectedInterpretation: false,
    });
    const s = await svc.startCampaign(buildWorkbookBytes(sampleSheets()), "k");
    if (!s.ok) throw new Error();
    return { svc, cid: s.campaign.id };
  }

  it("Gemini cannot override the rules: 'ACCEPT ₹99,999' still only gets one counter at the maximum", async () => {
    const { svc, cid } = await serviceWith({ intent: "ACCEPT", requested_fee: 99999, reason: "yes", confidence: 1 });
    const r = await svc.handleReply(cid, "INV-001", { body: "Yes for ₹99,999", messageId: "m" });
    expect(r.decision.rule).toBe("R4_COUNTER_AT_MAX");
    expect(r.record).toMatchObject({ currentOffer: 15000, negotiatedFee: null });
  });

  it("a fee Gemini invents (not in the reply) cannot create a deal", async () => {
    const { svc, cid } = await serviceWith({ intent: "COUNTEROFFER", requested_fee: 14500, reason: "x", confidence: 0.99 });
    const r = await svc.handleReply(cid, "INV-001", { body: "sounds good", messageId: "m" });
    expect(r.record.negotiatedFee).toBeNull();
  });
});

describe("AI provider selection", () => {
  it.each([
    [{ GEMINI_API_KEY: "g" }, "gemini", "gemini-3.5-flash-lite"],
    [{ GOOGLE_API_KEY: "g" }, "gemini", "gemini-3.5-flash-lite"],
    [{ ANTHROPIC_API_KEY: "a" }, "claude", "claude-opus-5-5"],
    [{ GEMINI_API_KEY: "g", ANTHROPIC_API_KEY: "a" }, "gemini", "gemini-3.5-flash-lite"],
    [{ GEMINI_API_KEY: "g", ANTHROPIC_API_KEY: "a", AI_PROVIDER: "claude" }, "claude", "claude-opus-5-5"],
    [{ GEMINI_API_KEY: "g", GEMINI_MODEL: "gemini-3.6-flash" }, "gemini", "gemini-3.6-flash"],
    [{ GEMINI_API_KEY: "g", AI_MODE: "simulation" }, null, "claude-opus-5-5"],
    [{ AI_PROVIDER: "gemini" }, null, "claude-opus-5-5"],
    [{}, null, "claude-opus-5-5"],
  ] as const)("%j → %s", (env, provider, model) => {
    const c = loadConfig(env as Record<string, string>);
    expect(c.ai.provider).toBe(provider);
    expect(c.ai.mode).toBe(provider ? "live" : "simulation");
    expect(c.ai.model).toBe(model);
  });
});

describe("AI health check", () => {
  const svc = (interpreter: ConstructorParameters<typeof CampaignService>[2]) =>
    new CampaignService(new MemoryRepository(), new SimulatedMailer(), interpreter, { brandEmail: "b@x.com", followUpWaitMs: 1, allowInjectedInterpretation: false });

  it("passes when the AI reads a clear acceptance correctly", async () => {
    const { client } = fake(() => ok({ intent: "ACCEPT", requested_fee: null, reason: "yes", confidence: 0.98 }));
    expect(await svc(new FallbackInterpreter(new GeminiInterpreter({ client }), new SimulatedInterpreter(), () => {})).aiHealth()).toMatchObject({ ok: true });
  });

  it("fails (and says why) when the AI call falls back to the keyword reader", async () => {
    const { client } = fake(() => {
      throw new ApiError({ message: "API key not valid", status: 403 });
    });
    const h = await svc(new FallbackInterpreter(new GeminiInterpreter({ client }), new SimulatedInterpreter(), () => {})).aiHealth();
    expect(h.ok).toBe(false);
    expect(h.detail).toMatch(/API key/);
  });

  it("reports the keyword reader when no AI key is set", async () => {
    expect(await svc(new SimulatedInterpreter()).aiHealth()).toEqual({ ok: true, detail: "keyword reader (no AI key set)" });
  });
});
