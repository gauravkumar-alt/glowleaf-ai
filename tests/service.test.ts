import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SimulatedInterpreter, type Mailer, type ReplyInterpreter } from "@/lib/server/adapters";
import { CampaignService } from "@/lib/server/service";
import { FileRepository } from "@/lib/server/store/file-store";
import { MemoryRepository } from "@/lib/server/store/memory-store";
import type { Repository } from "@/lib/server/store/types";
import { buildWorkbookBytes, sampleSheets } from "@/lib/domain/sample-workbook";
import type { EmailMessage } from "@/lib/domain/types";

const HOUR = 3_600_000;

/** Mailer that records every delivery and can be told to fail. */
class RecordingMailer implements Mailer {
  readonly mode = "simulation" as const;
  sent: EmailMessage[] = [];
  failNext = 0;
  async send(email: EmailMessage) {
    if (this.failNext > 0) {
      this.failNext--;
      throw new Error("SMTP down");
    }
    this.sent.push(email);
    return { providerId: `p-${this.sent.length}` };
  }
  keys() {
    return this.sent.map((e) => e.idempotencyKey);
  }
}

function setup(opts: { repo?: Repository; interpreter?: ReplyInterpreter; allowInjected?: boolean } = {}) {
  let t = Date.parse("2027-01-01T09:00:00Z");
  const clock = {
    now: () => new Date(t).toISOString(),
    advance: (ms: number) => (t += ms),
  };
  const mailer = new RecordingMailer();
  const repo = opts.repo ?? new MemoryRepository();
  const svc = new CampaignService(repo, mailer, opts.interpreter ?? new SimulatedInterpreter(), {
    brandEmail: "partnerships@glowleaf.example.com",
    followUpWaitMs: 72 * HOUR,
    allowInjectedInterpretation: opts.allowInjected ?? true,
    now: clock.now,
  });
  return { svc, mailer, repo, clock };
}

const workbook = () => buildWorkbookBytes(sampleSheets());

async function started() {
  const ctx = setup();
  const res = await ctx.svc.startCampaign(workbook(), "key-1");
  if (!res.ok) throw new Error("start failed");
  return { ...ctx, cid: res.campaign.id };
}

describe("starting a campaign", () => {
  it("does not send anything or create a campaign for an invalid workbook", async () => {
    const { svc, mailer } = setup();
    const s = sampleSheets();
    s.Invitations[1][6] = ""; // missing manager email
    const res = await svc.startCampaign(buildWorkbookBytes(s));
    expect(res.ok).toBe(false);
    expect(mailer.sent).toHaveLength(0);
    expect(await svc.getCampaignView()).toBeNull();
  });

  it("sends exactly one initial offer per invitation, at the standard fee", async () => {
    const { svc, mailer, cid } = await started();
    expect(mailer.sent).toHaveLength(12);
    expect(new Set(mailer.sent.map((e) => e.to)).size).toBe(12);
    expect(mailer.sent.every((e) => e.kind === "INITIAL_OFFER" && /^\[INV-\d{3}\] /.test(e.subject))).toBe(true);
    const view = (await svc.getCampaignView(cid))!;
    expect(view.records.every((r) => r.status === "PENDING" && r.emailsSent === 1 && r.initialOffer === r.creator.standardFee)).toBe(true);
  });

  it("is idempotent: retrying with the same key returns the same campaign and sends nothing", async () => {
    const { svc, mailer, cid } = await started();
    const again = await svc.startCampaign(workbook(), "key-1");
    expect(again.ok && again.created).toBe(false);
    expect(again.ok && again.campaign.id).toBe(cid);
    expect(mailer.sent).toHaveLength(12);
  });

  it("defaults the idempotency key to the file contents", async () => {
    const { svc, mailer } = setup();
    const [a, b] = await Promise.all([svc.startCampaign(workbook()), svc.startCampaign(workbook())]);
    expect(a.ok && b.ok && a.campaign.id === b.campaign.id).toBe(true);
    expect(mailer.sent).toHaveLength(12);
  });

  it("a failed send is retried later without ever duplicating an email", async () => {
    const { svc, mailer } = setup();
    mailer.failNext = 3;
    await svc.startCampaign(workbook(), "k");
    expect(mailer.sent).toHaveLength(9);
    const pending = await svc.listOutbox();
    expect(pending.filter((o) => o.status === "PENDING")).toHaveLength(3);
    await svc.dispatchOutbox();
    await svc.dispatchOutbox(); // second run must be a no-op
    expect(mailer.sent).toHaveLength(12);
    expect(new Set(mailer.keys()).size).toBe(12);
  });

  it("concurrent dispatch calls never send the same email twice", async () => {
    const { svc, mailer } = setup();
    mailer.failNext = 12;
    await svc.startCampaign(workbook(), "k");
    await Promise.all([svc.dispatchOutbox(), svc.dispatchOutbox(), svc.dispatchOutbox()]);
    expect(mailer.sent).toHaveLength(12);
    expect(new Set(mailer.keys()).size).toBe(12);
  });
});

describe("replies and follow-ups", () => {
  it("processes a natural-language reply through reader → rules → email", async () => {
    const { svc, mailer, cid } = await started();
    const res = await svc.handleReply(cid, "INV-001", { body: "Could you do ₹14,000? Then I'm in.", messageId: "g-1" });
    expect(res.decision.rule).toBe("R3_ACCEPT_REQUESTED_WITHIN_MAX");
    expect(res.record).toMatchObject({ status: "CONFIRMED", negotiatedFee: 14000 });
    expect(mailer.sent.at(-1)).toMatchObject({ kind: "CONFIRMATION", to: "aanya.mehra@example.com" });
  });

  it("the same reply delivered twice (same messageId) only acts once", async () => {
    const { svc, mailer, cid } = await started();
    await svc.handleReply(cid, "INV-001", { body: "Let me think", messageId: "g-1" });
    const second = await svc.handleReply(cid, "INV-001", { body: "Let me think", messageId: "g-1" });
    expect(second.decision.rule).toBe("IGNORED_DUPLICATE");
    expect(mailer.sent.filter((e) => e.kind === "CLARIFICATION")).toHaveLength(1);
  });

  it("an AI failure degrades to UNCLEAR (clarification), never a crash or a deal", async () => {
    const broken: ReplyInterpreter = { mode: "live", interpret: async () => { throw new Error("API down"); } };
    const { svc } = setup({ interpreter: broken });
    const s = await svc.startCampaign(workbook(), "k");
    const res = await svc.handleReply(s.ok ? s.campaign.id : "", "INV-001", { body: "yes!", messageId: "x" });
    expect(res.decision.rule).toBe("R8_ASK_CLARIFICATION");
  });

  it("two identical replies without a messageId are both processed (not mistaken for duplicates)", async () => {
    const { svc, cid } = await started();
    await svc.handleReply(cid, "INV-001", { body: "hmm" });
    const second = await svc.handleReply(cid, "INV-001", { body: "hmm" });
    expect(second.decision.rule).toBe("R9_DECLINE_STILL_UNCLEAR");
  });

  it("does not call the AI for duplicates or finished invitations", async () => {
    let calls = 0;
    const counting: ReplyInterpreter = { mode: "simulation", interpret: async (t) => { calls++; return new SimulatedInterpreter().interpret(t); } };
    const { svc } = setup({ interpreter: counting });
    const s = await svc.startCampaign(workbook(), "k");
    const cid = s.ok ? s.campaign.id : "";
    await svc.handleReply(cid, "INV-001", { body: "Yes, count me in", messageId: "a" });
    await svc.handleReply(cid, "INV-001", { body: "Yes, count me in", messageId: "a" });
    await svc.handleReply(cid, "INV-001", { body: "Actually can I get more?", messageId: "b" });
    expect(calls).toBe(1);
  });

  it("ignores injected interpretations when not allowed (live mode)", async () => {
    const { svc } = setup({ allowInjected: false });
    const s = await svc.startCampaign(workbook(), "k");
    const res = await svc.handleReply(s.ok ? s.campaign.id : "", "INV-001", {
      body: "hmm, maybe",
      messageId: "x",
      interpretation: { intent: "ACCEPT", requested_fee: 99999, reason: "forged", confidence: 1 },
    });
    expect(res.record.status).not.toBe("CONFIRMED");
  });

  it("runDueFollowUps: nothing before the wait, one reminder after, NO_RESPONSE after the next wait", async () => {
    const { svc, mailer, clock, cid } = await started();
    await svc.handleReply(cid, "INV-001", { body: "yes, happy to", messageId: "y" }); // INV-001 resolves
    clock.advance(71 * HOUR);
    expect((await svc.runDueFollowUps(cid)).processed).toHaveLength(0);
    clock.advance(2 * HOUR);
    expect((await svc.runDueFollowUps(cid)).processed).toHaveLength(11);
    expect(mailer.sent.filter((e) => e.kind === "REMINDER")).toHaveLength(11);
    expect((await svc.runDueFollowUps(cid)).processed).toHaveLength(0); // reminder just sent, wait restarts
    clock.advance(73 * HOUR);
    await svc.runDueFollowUps(cid);
    const view = (await svc.getCampaignView(cid))!;
    expect(view.stats.noResponse).toBe(11);
    expect(view.stats.confirmed).toBe(1);
    clock.advance(500 * HOUR);
    expect((await svc.runDueFollowUps(cid)).processed).toHaveLength(0);
    expect(mailer.sent.filter((e) => e.kind === "REMINDER")).toHaveLength(11);
  });

  it("returns a NotFoundError for unknown invitations", async () => {
    const { svc, cid } = await started();
    await expect(svc.handleReply(cid, "INV-404", { body: "hi" })).rejects.toThrow(/not found/);
  });
});

describe("simulation demo", () => {
  it("resolves every invitation and keeps them independent", async () => {
    const { svc, mailer, cid } = await started();
    await svc.runDemo(cid);
    const view = (await svc.getCampaignView(cid))!;
    const byId = Object.fromEntries(view.records.map((r) => [r.inviteId, r]));
    expect(view.stats.completionPct).toBe(100);
    expect(byId["INV-001"]).toMatchObject({ status: "CONFIRMED", negotiatedFee: 12000 });
    expect(byId["INV-003"]).toMatchObject({ status: "CONFIRMED", negotiatedFee: 18000 }); // accepted max counter
    expect(byId["INV-004"].status).toBe("DECLINED");
    expect(byId["INV-005"].status).toBe("ESCALATED");
    expect(byId["INV-006"].status).toBe("ESCALATED");
    expect(byId["INV-008"].status).toBe("DECLINED");
    expect(byId["INV-009"]).toMatchObject({ status: "DECLINED", optedOut: true, emailsSent: 1 });
    expect(byId["INV-010"].status).toBe("NO_RESPONSE");
    for (const r of view.records) {
      if (r.negotiatedFee !== null) expect(r.negotiatedFee).toBeLessThanOrEqual(r.creator.maxFee);
    }
    const escalations = mailer.sent.filter((e) => e.kind === "ESCALATION");
    expect(escalations.map((e) => e.subject).sort()).toEqual(["ESCALATION [INV-005]", "ESCALATION [INV-006]"]);
    expect(mailer.sent.filter((e) => e.kind === "SUMMARY")).toHaveLength(1);
    // running the demo again does nothing: everything is terminal
    const before = mailer.sent.length;
    await svc.runDemo(cid);
    expect(mailer.sent.length).toBe(before);
  });
});

describe("persistence", () => {
  let dir: string | null = null;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it("a campaign survives an app restart (new service + new repository on the same file)", async () => {
    dir = mkdtempSync(path.join(tmpdir(), "glowleaf-"));
    const file = path.join(dir, "store.json");
    const first = setup({ repo: new FileRepository(file) });
    const s = await first.svc.startCampaign(workbook(), "k");
    const cid = s.ok ? s.campaign.id : "";
    await first.svc.handleReply(cid, "INV-002", { body: "My rate is ₹20,000", messageId: "m" });

    const second = setup({ repo: new FileRepository(file) }); // "restart"
    const view = (await second.svc.getCampaignView())!;
    expect(view.campaign.id).toBe(cid);
    expect(view.records.find((r) => r.inviteId === "INV-002")).toMatchObject({ status: "NEGOTIATING", counteredAtMax: true, currentOffer: 13000 });
    // and negotiation continues where it left off
    const res = await second.svc.handleReply(cid, "INV-002", { body: "Okay, ₹13,000 works for me", messageId: "n" });
    expect(res.record).toMatchObject({ status: "CONFIRMED", negotiatedFee: 13000 });
    expect(second.mailer.sent.map((e) => e.kind)).toEqual(["CONFIRMATION"]); // no re-sending of old emails
  });
});
