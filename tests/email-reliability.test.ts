/** Phase B: delivery reliability — suppression at send time, failure handling, retries, duplicate protection. */
import { describe, expect, it } from "vitest";
import { deliveryStats } from "@/lib/domain/dashboard";
import { buildWorkbookBytes, sampleSheets } from "@/lib/domain/sample-workbook";
import type { EmailMessage } from "@/lib/domain/types";
import { SendError, SimulatedInterpreter, type Mailer } from "@/lib/server/adapters";
import { isRetryableResendError } from "@/lib/server/resend-email";
import { CampaignService } from "@/lib/server/service";
import { MemoryRepository } from "@/lib/server/store/memory-store";

/** Mailer whose behaviour per recipient/kind can be scripted. */
class ScriptedMailer implements Mailer {
  readonly mode = "live" as const;
  sent: EmailMessage[] = [];
  failWith: ((e: EmailMessage) => Error | null) | null = null;
  async send(e: EmailMessage) {
    const err = this.failWith?.(e) ?? null;
    if (err) throw err;
    this.sent.push(e);
    return { providerId: `p-${this.sent.length}` };
  }
  count(kind: string, to?: string) {
    return this.sent.filter((e) => e.kind === kind && (!to || e.to === to)).length;
  }
}

async function setup(mailer = new ScriptedMailer()) {
  let t = Date.parse("2027-01-01T09:00:00Z");
  const repo = new MemoryRepository();
  const svc = new CampaignService(repo, mailer, new SimulatedInterpreter(), {
    brandEmail: "b@glowleaf.example.com",
    followUpWaitMs: 60_000,
    allowInjectedInterpretation: false,
    now: () => new Date((t += 1000)).toISOString(),
  });
  return { svc, repo, mailer, start: async (key = "k") => {
    const s = await svc.startCampaign(buildWorkbookBytes(sampleSheets()), key);
    if (!s.ok) throw new Error("start failed");
    return s.campaign.id;
  } };
}
const AANYA = "aanya.mehra@example.com";

describe("suppression at send time", () => {
  it("an email still queued when the creator opts out is never sent", async () => {
    const { svc, repo, mailer, start } = await setup();
    mailer.failWith = (e) => (e.to === AANYA ? new SendError("provider down", true) : null); // Aanya's offer stays queued
    const cid = await start();
    expect(mailer.count("INITIAL_OFFER", AANYA)).toBe(0);
    mailer.failWith = null;
    await svc.handleReply(cid, "INV-001", { body: "Please stop emailing me", messageId: "m1" }); // dispatch runs right after
    expect(mailer.count("INITIAL_OFFER", AANYA)).toBe(0);
    const entry = (await repo.listOutbox({ campaignId: cid })).find((o) => o.inviteId === "INV-001")!;
    expect(entry).toMatchObject({ status: "FAILED", failureKind: "SUPPRESSED" });
    // …and the retry button never resurrects it
    await svc.retryFailedEmails(cid);
    expect(mailer.count("INITIAL_OFFER", AANYA)).toBe(0);
  });

  it("manager emails are not affected by a creator's opt-out", async () => {
    const { svc, mailer, start } = await setup();
    const cid = await start();
    await svc.handleReply(cid, "INV-001", { body: "Only with an exclusivity clause", messageId: "a" });
    await svc.handleReply(cid, "INV-001", { body: "unsubscribe", messageId: "b" });
    expect(mailer.count("ESCALATION")).toBe(1);
  });
});

describe("failure handling", () => {
  it("a permanent rejection fails immediately and is not retried automatically", async () => {
    const { svc, repo, mailer, start } = await setup();
    let calls = 0;
    mailer.failWith = (e) => (e.to === AANYA ? (calls++, new SendError("Resend: invalid from address", false)) : null);
    const cid = await start();
    await svc.dispatchOutbox();
    await svc.dispatchOutbox();
    expect(calls).toBe(1);
    expect((await repo.listOutbox({ campaignId: cid })).find((o) => o.inviteId === "INV-001")).toMatchObject({ status: "FAILED", failureKind: "PERMANENT", attempts: 1 });
  });

  it("an allowlist block is reported as BLOCKED", async () => {
    const { repo, mailer, start } = await setup();
    mailer.failWith = (e) => (e.to === AANYA ? new SendError("Not sent: not in EMAIL_ALLOWLIST.", false, "BLOCKED") : null);
    const cid = await start();
    expect((await repo.listOutbox({ campaignId: cid })).find((o) => o.inviteId === "INV-001")!.failureKind).toBe("BLOCKED");
  });

  it("a temporary error is retried, and gives up after 3 attempts", async () => {
    const { svc, repo, mailer, start } = await setup();
    mailer.failWith = (e) => (e.to === AANYA ? new SendError("rate limited", true) : null);
    const cid = await start(); // attempt 1
    await svc.dispatchOutbox(); // attempt 2
    await svc.dispatchOutbox(); // attempt 3 → give up
    await svc.dispatchOutbox(); // nothing left to try
    expect((await repo.listOutbox({ campaignId: cid })).find((o) => o.inviteId === "INV-001")).toMatchObject({
      status: "FAILED",
      failureKind: "RETRIES_EXHAUSTED",
      attempts: 3,
    });
  });

  it("retryFailedEmails re-sends failed emails exactly once", async () => {
    const { svc, mailer, start } = await setup();
    mailer.failWith = (e) => (e.to === AANYA ? new SendError("down", false) : null);
    const cid = await start();
    mailer.failWith = null;
    const res = await svc.retryFailedEmails(cid);
    expect(res).toMatchObject({ requeued: 1, sent: 1, failed: 0 });
    await svc.retryFailedEmails(cid);
    expect(mailer.count("INITIAL_OFFER", AANYA)).toBe(1);
  });

  it.each([
    [{ name: "rate_limit_exceeded", statusCode: 429 }, true],
    [{ name: "internal_server_error", statusCode: 500 }, true],
    [{ name: "daily_quota_exceeded", statusCode: 429 }, true],
    [{ name: "validation_error", statusCode: 422 }, false],
    [{ name: "invalid_from_address", statusCode: 422 }, false],
    [{ name: "invalid_idempotent_request", statusCode: 409 }, false],
    [null, true],
  ])("Resend error %j → retryable %s", (err, expected) => {
    expect(isRetryableResendError(err)).toBe(expected);
  });
});

describe("duplicate protection under retries and races", () => {
  it("double-clicked Start (two simultaneous requests, same key) → one campaign, 12 offers", async () => {
    const { svc, mailer } = await setup();
    const bytes = buildWorkbookBytes(sampleSheets());
    const [a, b] = await Promise.all([svc.startCampaign(bytes, "click-1"), svc.startCampaign(bytes, "click-1")]);
    expect(a.ok && b.ok && a.campaign.id === b.campaign.id).toBe(true);
    expect(mailer.count("INITIAL_OFFER")).toBe(12);
  });

  it("the same webhook delivered twice → one decision, one reply email", async () => {
    const { svc, mailer, start } = await setup();
    await start();
    const email = { messageId: "<dup@mail>", from: AANYA, subject: "Re: [INV-001] Glowleaf Creator Collaboration", text: "Yes, count me in!", date: "2027-01-02T00:00:00Z" };
    await Promise.all([svc.handleInboundEmail(email), svc.handleInboundEmail(email)]);
    await svc.handleInboundEmail(email);
    expect(mailer.count("CONFIRMATION", AANYA)).toBe(1);
  });

  it("simultaneous timeouts send only one reminder", async () => {
    const { svc, mailer, start } = await setup();
    const cid = await start();
    await Promise.all([svc.handleTimeout(cid, "INV-001"), svc.handleTimeout(cid, "INV-001"), svc.handleTimeout(cid, "INV-001")]);
    expect(mailer.count("REMINDER", AANYA)).toBe(1);
  });

  it("two different replies racing on one invitation never produce two escalations or a deal after escalation", async () => {
    const { svc, mailer, start } = await setup();
    const cid = await start();
    await Promise.all([
      svc.handleReply(cid, "INV-001", { body: "Only if it's exclusive", messageId: "x1" }),
      svc.handleReply(cid, "INV-001", { body: "Exclusive deal please", messageId: "x2" }),
    ]);
    const r = (await svc.getRecord(cid, "INV-001"))!;
    expect(r.status).toBe("ESCALATED");
    expect(mailer.count("ESCALATION")).toBe(1);
    expect(r.messages.filter((m) => m.direction === "INBOUND")).toHaveLength(2); // both replies kept in history
  });

  it("repeated report sends never duplicate the summary", async () => {
    const { svc, mailer, start } = await setup();
    const cid = await start();
    await svc.runDemo(cid);
    await Promise.all([svc.sendReport(cid), svc.sendReport(cid), svc.retryFailedEmails(cid)]);
    expect(mailer.count("SUMMARY")).toBe(1);
  });
});

describe("deliveryStats", () => {
  it("counts sent, waiting, failed and opt-out-stopped emails separately", () => {
    const row = (status: "SENT" | "PENDING" | "FAILED", failureKind: string | null = null) => ({ key: Math.random().toString(), inviteId: "INV-1", kind: "X", to: "a", status, failureKind, lastError: null });
    const s = deliveryStats([row("SENT"), row("SENT"), row("PENDING"), row("FAILED", "PERMANENT"), row("FAILED", "SUPPRESSED")]);
    expect(s).toMatchObject({ sent: 2, waiting: 1, failed: 1, suppressed: 1 });
    expect(s.failedRows).toHaveLength(1);
  });
});
