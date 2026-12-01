/**
 * HTTP-level tests: the real Next.js route handlers, called exactly as an automated grader would
 * (status codes, JSON shapes, error responses). Simulation mode, local-file storage in a temp dir.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildWorkbookBytes, sampleSheets } from "@/lib/domain/sample-workbook";

const dir = mkdtempSync(path.join(tmpdir(), "glowleaf-api-"));
type Handler = (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;
const routes: Record<string, Record<string, Handler>> = {};

beforeAll(async () => {
  process.env.DATA_DIR = dir;
  delete process.env.SIMULATION_MODE; // default = simulation
  delete process.env.RESEND_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.SUPABASE_URL;
  const load = async (name: string, p: string) => (routes[name] = (await import(p)) as unknown as Record<string, Handler>);
  await load("health", "@/app/api/health/route");
  await load("validate", "@/app/api/workbook/validate/route");
  await load("campaigns", "@/app/api/campaigns/route");
  await load("current", "@/app/api/campaigns/current/route");
  await load("reply", "@/app/api/campaigns/[campaignId]/invitations/[inviteId]/reply/route");
  await load("timeout", "@/app/api/campaigns/[campaignId]/invitations/[inviteId]/timeout/route");
  await load("simulate", "@/app/api/campaigns/[campaignId]/invitations/[inviteId]/simulate/route");
  await load("decision", "@/app/api/campaigns/[campaignId]/invitations/[inviteId]/decision/route");
  await load("demo", "@/app/api/campaigns/[campaignId]/demo/route");
  await load("report", "@/app/api/campaigns/[campaignId]/report/route");
  await load("outbox", "@/app/api/campaigns/[campaignId]/outbox/route");
  await load("retry", "@/app/api/campaigns/[campaignId]/outbox/retry/route");
  await load("review", "@/app/api/review/route");
  await load("webhook", "@/app/api/webhooks/resend/route");
  await load("reset", "@/app/api/simulation/reset/route");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const ctx = (params: Record<string, string> = {}) => ({ params: Promise.resolve(params) });
const post = (body?: BodyInit, headers?: HeadersInit) => new Request("http://test/api", { method: "POST", body, headers });
const postJson = (obj: unknown) => post(JSON.stringify(obj), { "content-type": "application/json" });
const fileForm = (bytes: Uint8Array) => {
  const f = new FormData();
  f.append("file", new Blob([bytes as BlobPart]), "campaign.xlsx");
  return f;
};
async function call(name: string, method: string, req: Request, params: Record<string, string> = {}) {
  const res = await routes[name][method](req, ctx(params));
  return { status: res.status, body: await res.json() };
}
async function startSample(key: string) {
  const r = await call("campaigns", "POST", post(fileForm(buildWorkbookBytes(sampleSheets())), { "Idempotency-Key": key }));
  return { ...r, cid: r.body.campaign?.id as string };
}

describe("health", () => {
  it("reports simulation mode and never leaks secrets", async () => {
    const r = await call("health", "GET", new Request("http://test/api/health"));
    expect(r).toMatchObject({ status: 200, body: { ok: true, simulation: true, integrations: { ai: "simulation", email: "simulation" } } });
    expect(JSON.stringify(r.body)).not.toMatch(/key|secret|password/i);
  });
});

describe("POST /api/workbook/validate", () => {
  it("valid workbook → 200 valid:true with parsed data", async () => {
    const r = await call("validate", "POST", post(fileForm(buildWorkbookBytes(sampleSheets()))));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ valid: true, summary: { creators: 12, invitations: 12 } });
  });

  it("invalid workbook → 200 valid:false with located, explained errors (nothing sent)", async () => {
    const s = sampleSheets();
    s.Creators[2][2] = "";
    const r = await call("validate", "POST", post(fileForm(buildWorkbookBytes(s))));
    expect(r.body.valid).toBe(false);
    expect(r.body.errors[0]).toMatchObject({ code: "MISSING_VALUE", sheet: "Creators", row: 3, column: "Email", why: expect.any(String), fix: expect.any(String) });
  });

  it("no file → 400; not an Excel file → 200 valid:false UNREADABLE_FILE; JSON sheets accepted", async () => {
    expect((await call("validate", "POST", post(new FormData()))).status).toBe(400);
    const txt = await call("validate", "POST", post("hello", { "content-type": "application/octet-stream" }));
    expect(txt.body.errors[0].code).toBe("UNREADABLE_FILE");
    expect((await call("validate", "POST", postJson({ sheets: sampleSheets() }))).body.valid).toBe(true);
  });
});

describe("POST /api/campaigns", () => {
  it("201 on start, 200 (same campaign, nothing re-sent) on retry with the same key, 422 when invalid", async () => {
    await call("reset", "POST", post());
    const a = await startSample("grader-1");
    expect(a.status).toBe(201);
    expect(a.body.records).toHaveLength(12);
    const b = await startSample("grader-1");
    expect(b.status).toBe(200);
    expect(b.body.created).toBe(false);
    expect(b.cid).toBe(a.cid);
    const outbox = await call("outbox", "GET", new Request("http://test"), { campaignId: a.cid });
    expect(outbox.body.outbox.filter((o: { email: { kind: string } }) => o.email.kind === "INITIAL_OFFER")).toHaveLength(12);

    const bad = sampleSheets();
    bad.Invitations[1][6] = "";
    const c = await call("campaigns", "POST", post(fileForm(buildWorkbookBytes(bad))));
    expect(c.status).toBe(422);
    expect(c.body.error.code).toBe("INVALID_WORKBOOK");
  });

  it("no file → 400", async () => {
    expect((await call("campaigns", "POST", post(new FormData()))).status).toBe(400);
  });
});

describe("replies, timeouts and simulation", () => {
  it("reply with an injected interpretation (simulation) drives the rules engine", async () => {
    await call("reset", "POST", post());
    const { cid } = await startSample("r-1");
    const r = await call(
      "reply",
      "POST",
      postJson({ body: "Can you do 14000?", messageId: "m-1", interpretation: { intent: "COUNTEROFFER", requested_fee: 14000, reason: "t", confidence: 0.95 } }),
      { campaignId: cid, inviteId: "INV-001" },
    );
    expect(r).toMatchObject({ status: 200, body: { decision: { rule: "R3_ACCEPT_REQUESTED_WITHIN_MAX" }, record: { status: "CONFIRMED", negotiatedFee: 14000 } } });
    const dup = await call("reply", "POST", postJson({ body: "Can you do 14000?", messageId: "m-1" }), { campaignId: cid, inviteId: "INV-001" });
    expect(dup.body.emails).toHaveLength(0);
  });

  it("natural-language reply (no interpretation) is read and decided", async () => {
    await call("reset", "POST", post());
    const { cid } = await startSample("r-2");
    const r = await call("reply", "POST", postJson({ body: "Please remove me from your list." }), { campaignId: cid, inviteId: "INV-002" });
    expect(r.body.record).toMatchObject({ status: "DECLINED", optedOut: true });
  });

  it("bad reply body → 400; unknown invitation → 404", async () => {
    await call("reset", "POST", post());
    const { cid } = await startSample("r-3");
    expect((await call("reply", "POST", post("nope"), { campaignId: cid, inviteId: "INV-001" })).status).toBe(400);
    expect((await call("reply", "POST", postJson({ body: "hi" }), { campaignId: cid, inviteId: "INV-404" })).status).toBe(404);
  });

  it("timeout: one reminder, then NO_RESPONSE", async () => {
    await call("reset", "POST", post());
    const { cid } = await startSample("r-4");
    const p = { campaignId: cid, inviteId: "INV-003" };
    expect((await call("timeout", "POST", post(), p)).body.decision.rule).toBe("R10_SEND_REMINDER");
    expect((await call("timeout", "POST", post(), p)).body.record.status).toBe("NO_RESPONSE");
    expect((await call("timeout", "POST", post(), p)).body.emails).toHaveLength(0);
  });

  it("simulate: valid action works, unknown action → 400", async () => {
    await call("reset", "POST", post());
    const { cid } = await startSample("r-5");
    expect((await call("simulate", "POST", postJson({ action: "EXCLUSIVITY" }), { campaignId: cid, inviteId: "INV-005" })).body.record.status).toBe("ESCALATED");
    expect((await call("simulate", "POST", postJson({ action: "DANCE" }), { campaignId: cid, inviteId: "INV-001" })).status).toBe(400);
  });
});

describe("report, escalation decisions, outbox, review, webhook", () => {
  it("report: 409 while open; after the demo exactly one summary in the required format", async () => {
    await call("reset", "POST", post());
    const { cid } = await startSample("rep-1");
    expect((await call("report", "POST", post(), { campaignId: cid })).status).toBe(409);
    await call("demo", "POST", post(), { campaignId: cid });
    const rep = await call("report", "GET", new Request("http://test"), { campaignId: cid });
    expect(rep.body.complete).toBe(true);
    expect(rep.body.lines).toHaveLength(12);
    for (const l of rep.body.lines) expect(l).toMatch(/^INV-\d{3} \| (CONFIRMED|DECLINED|NO_RESPONSE|ESCALATED) \| (\d+|-)$/);
    expect(rep.body.emails).toHaveLength(1);
    expect(rep.body.emails[0].body).toBe(rep.body.lines.join("\n"));
    expect((await call("report", "POST", post(), { campaignId: cid })).status).toBe(200);
    expect((await call("report", "GET", new Request("http://test"), { campaignId: cid })).body.emails).toHaveLength(1);
  });

  it("decision: escalated → 200 and no email; not escalated → 409; bad outcome → 400", async () => {
    await call("reset", "POST", post());
    const { cid } = await startSample("dec-1");
    await call("simulate", "POST", postJson({ action: "AD_RIGHTS" }), { campaignId: cid, inviteId: "INV-006" });
    const ok = await call("decision", "POST", postJson({ outcome: "REJECTED", note: "No paid usage" }), { campaignId: cid, inviteId: "INV-006" });
    expect(ok).toMatchObject({ status: 200, body: { record: { status: "ESCALATED", escalationDecision: { outcome: "REJECTED" } } } });
    expect((await call("decision", "POST", postJson({ outcome: "APPROVED" }), { campaignId: cid, inviteId: "INV-001" })).status).toBe(409);
    expect((await call("decision", "POST", postJson({ outcome: "MAYBE" }), { campaignId: cid, inviteId: "INV-006" })).status).toBe(400);
  });

  it("outbox retry and review endpoints respond predictably", async () => {
    await call("reset", "POST", post());
    const { cid } = await startSample("misc-1");
    expect((await call("retry", "POST", post(), { campaignId: cid })).body).toMatchObject({ requeued: 0 });
    expect((await call("review", "GET", new Request("http://test"))).body).toEqual({ items: [] });
    expect((await call("review", "POST", postJson({ action: "assign" }))).status).toBe(400);
    expect((await call("review", "POST", postJson({ action: "dismiss", itemId: "nope" }))).status).toBe(404);
  });

  it("webhook is refused (503) when real email is not configured", async () => {
    expect((await call("webhook", "POST", postJson({ type: "email.received" }))).status).toBe(503);
  });

  it("current campaign endpoint returns the latest campaign with stats", async () => {
    const r = await call("current", "GET", new Request("http://test"));
    expect(r.status).toBe(200);
    expect(r.body.stats.total).toBe(12);
  });
});
