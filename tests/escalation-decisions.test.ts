/** Phase E–F: manager decisions on escalations are recorded safely and never act on their own. */
import { describe, expect, it } from "vitest";
import { buildWorkbookBytes, sampleSheets } from "@/lib/domain/sample-workbook";
import { summaryBody } from "@/lib/domain/report";
import type { EmailMessage } from "@/lib/domain/types";
import { SimulatedInterpreter, type Mailer } from "@/lib/server/adapters";
import { CampaignService } from "@/lib/server/service";
import { MemoryRepository } from "@/lib/server/store/memory-store";

class CountingMailer implements Mailer {
  readonly mode = "simulation" as const;
  sent: EmailMessage[] = [];
  async send(e: EmailMessage) {
    this.sent.push(e);
    return { providerId: e.id };
  }
}

async function setup(appUrl?: string) {
  const mailer = new CountingMailer();
  const svc = new CampaignService(new MemoryRepository(), mailer, new SimulatedInterpreter(), {
    brandEmail: "b@glowleaf.example.com",
    followUpWaitMs: 1,
    allowInjectedInterpretation: false,
    appUrl,
  });
  const s = await svc.startCampaign(buildWorkbookBytes(sampleSheets()), "k");
  if (!s.ok) throw new Error();
  return { svc, mailer, cid: s.campaign.id };
}

describe("manager decisions on escalations", () => {
  it("is recorded, sends nothing, and leaves the invitation ESCALATED", async () => {
    const { svc, mailer, cid } = await setup();
    await svc.handleReply(cid, "INV-005", { body: "Only with a 3-month exclusivity clause." });
    const before = mailer.sent.length;
    const res = await svc.recordEscalationDecision(cid, "INV-005", { outcome: "APPROVED", note: "Agreed 30 days exclusivity", agreedFee: 9500 });
    expect(res.decision.rule).toBe("MANAGER_DECISION_RECORDED");
    expect(res.emails).toHaveLength(0);
    expect(mailer.sent.length).toBe(before);
    expect(res.record).toMatchObject({
      status: "ESCALATED",
      negotiatedFee: null, // the agent's own negotiation result is untouched
      escalationDecision: { outcome: "APPROVED", note: "Agreed 30 days exclusivity", agreedFee: 9500 },
    });
  });

  it("does not change the final summary line (still ESCALATED | -)", async () => {
    const { svc, cid } = await setup();
    await svc.handleReply(cid, "INV-005", { body: "Exclusive only." });
    const r = (await svc.recordEscalationDecision(cid, "INV-005", { outcome: "APPROVED", note: "", agreedFee: 9000 })).record;
    expect(summaryBody([r])).toBe("INV-005 | ESCALATED | -");
  });

  it("is refused for invitations that are not escalated", async () => {
    const { svc, cid } = await setup();
    const res = await svc.recordEscalationDecision(cid, "INV-001", { outcome: "APPROVED", note: "", agreedFee: 99999 });
    expect(res.decision.rule).toBe("IGNORED_NOT_ESCALATED");
    expect(res.record.escalationDecision ?? null).toBeNull();
    expect(res.record.status).toBe("PENDING");
  });

  it("flags a manager-agreed fee above the approved maximum in the log (their call)", async () => {
    const { svc, cid } = await setup();
    await svc.handleReply(cid, "INV-005", { body: "Exclusive only." });
    const res = await svc.recordEscalationDecision(cid, "INV-005", { outcome: "APPROVED", note: "", agreedFee: 25000 });
    expect(res.decision.summary).toMatch(/above the approved maximum/);
  });

  it("can be updated later; the decision log keeps both", async () => {
    const { svc, cid } = await setup();
    await svc.handleReply(cid, "INV-006", { body: "If you run it as a paid ad I need usage rights." });
    await svc.recordEscalationDecision(cid, "INV-006", { outcome: "OTHER", note: "Asking legal", agreedFee: null });
    const r = (await svc.recordEscalationDecision(cid, "INV-006", { outcome: "REJECTED", note: "No paid usage this time", agreedFee: null })).record;
    expect(r.escalationDecision).toMatchObject({ outcome: "REJECTED", note: "No paid usage this time" });
    expect(r.decisions.filter((d) => d.rule === "MANAGER_DECISION_RECORDED")).toHaveLength(2);
  });

  it("sanitises input: long notes are cut, invalid fees ignored", async () => {
    const { svc, cid } = await setup();
    await svc.handleReply(cid, "INV-005", { body: "Exclusive only." });
    const r = (await svc.recordEscalationDecision(cid, "INV-005", { outcome: "OTHER", note: "x".repeat(5000), agreedFee: -5 })).record;
    expect(r.escalationDecision!.note).toHaveLength(2000);
    expect(r.escalationDecision!.agreedFee).toBeNull();
  });

  it("a creator's later reply on an escalated invitation is recorded but does not reopen it", async () => {
    const { svc, mailer, cid } = await setup();
    await svc.handleReply(cid, "INV-005", { body: "Exclusive only." });
    const before = mailer.sent.length;
    const r = await svc.handleReply(cid, "INV-005", { body: "Fine, no exclusivity, ₹9,000 works." });
    expect(r.record.status).toBe("ESCALATED");
    expect(r.emails).toHaveLength(0);
    expect(mailer.sent.length).toBe(before);
  });
});

describe("escalation email links to the dashboard", () => {
  it("includes a direct link when the app URL is known", async () => {
    const { svc, mailer, cid } = await setup("https://glowleaf-ai.vercel.app/");
    await svc.handleReply(cid, "INV-005", { body: "Exclusive only." });
    const esc = mailer.sent.find((e) => e.kind === "ESCALATION")!;
    expect(esc.body).toContain("Review and record your decision: https://glowleaf-ai.vercel.app/tracker/INV-005");
  });

  it("omits the link when no app URL is configured", async () => {
    const { svc, mailer, cid } = await setup();
    await svc.handleReply(cid, "INV-005", { body: "Exclusive only." });
    expect(mailer.sent.find((e) => e.kind === "ESCALATION")!.body).not.toContain("Review and record");
  });
});
