/** Phase C: replies are tied to exactly one invitation across all campaigns, or sent to human review. */
import { describe, expect, it } from "vitest";
import type { InboundEmail } from "@/lib/domain/inbound";
import { replyAddressFor, replyToken, tokenFromAddress } from "@/lib/domain/mail-ids";
import { buildWorkbookBytes, sampleSheets } from "@/lib/domain/sample-workbook";
import type { EmailMessage } from "@/lib/domain/types";
import { SimulatedInterpreter, type Mailer } from "@/lib/server/adapters";
import { CampaignService } from "@/lib/server/service";
import { MemoryRepository } from "@/lib/server/store/memory-store";

class CountingMailer implements Mailer {
  readonly mode = "live" as const;
  sent: EmailMessage[] = [];
  async send(e: EmailMessage) {
    this.sent.push(e);
    return { providerId: e.id };
  }
}

const BASE = "replies@abc.resend.app";
const ARJUN = "arjun.desai@example.com"; // creator of INV-005 in the sample workbook

async function twoCampaigns() {
  const mailer = new CountingMailer();
  let t = Date.parse("2027-01-01T09:00:00Z");
  const svc = new CampaignService(new MemoryRepository(), mailer, new SimulatedInterpreter(), {
    brandEmail: "partnerships@glowleaf.example.com",
    followUpWaitMs: 1,
    allowInjectedInterpretation: false,
    now: () => new Date((t += 1000)).toISOString(),
  });
  const a = await svc.startCampaign(buildWorkbookBytes(sampleSheets()), "A");
  const second = sampleSheets();
  second.Invitations = second.Invitations.map((r, i) => (i === 0 ? r : [...r.slice(0, 2), "Winter Glow 2027", ...r.slice(3)]));
  const b = await svc.startCampaign(buildWorkbookBytes(second), "B");
  if (!a.ok || !b.ok) throw new Error("start failed");
  return { svc, mailer, A: a.campaign.id, B: b.campaign.id };
}

let n = 0;
const email = (over: Partial<InboundEmail>): InboundEmail => ({
  messageId: `<m${++n}@mail.example>`,
  from: ARJUN,
  subject: "Re: [INV-005] Glowleaf Creator Collaboration",
  text: "Not interested, thanks.",
  date: "2027-01-03T10:00:00Z",
  ...over,
});
const to = (campaignId: string, inviteId: string) => [replyAddressFor(BASE, `${campaignId}:${inviteId}`)];

describe("audit D4: replies are never routed to the wrong campaign", () => {
  it("a reply to campaign A's INV-005 (via its reply address) changes A, not the newer campaign B", async () => {
    const { svc, A, B } = await twoCampaigns();
    const res = await svc.handleInboundEmail(email({ to: to(A, "INV-005") }));
    expect(res).toMatchObject({ processed: [{ campaignId: A, inviteId: "INV-005", rule: "R6_DECLINE_REJECTED" }] });
    expect((await svc.getRecord(A, "INV-005"))!.status).toBe("DECLINED");
    expect((await svc.getRecord(B, "INV-005"))!.status).toBe("PENDING");
  });

  it("the same reply to campaign B's address changes B only", async () => {
    const { svc, A, B } = await twoCampaigns();
    await svc.handleInboundEmail(email({ to: to(B, "INV-005") }));
    expect((await svc.getRecord(B, "INV-005"))!.status).toBe("DECLINED");
    expect((await svc.getRecord(A, "INV-005"))!.status).toBe("PENDING");
  });

  it("with only the subject to go on and INV-005 open in both campaigns, it goes to review (no guess)", async () => {
    const { svc, A, B } = await twoCampaigns();
    const res = await svc.handleInboundEmail(email({}));
    expect(res).toMatchObject({ processed: [], needsReview: [{ reason: "INV-005 exists in 2 campaigns for this creator; cannot tell which one." }] });
    expect((await svc.getRecord(A, "INV-005"))!.status).toBe("PENDING");
    expect((await svc.getRecord(B, "INV-005"))!.status).toBe("PENDING");
    const [item] = await svc.listReviewItems();
    expect(item.suggestions.map((s) => s.campaignId).sort()).toEqual([A, B].sort());
  });

  it("if only one of the two is still open, the subject match picks the open one", async () => {
    const { svc, A, B } = await twoCampaigns();
    await svc.handleReply(A, "INV-005", { body: "Yes, count me in" }); // A's INV-005 is now CONFIRMED
    await svc.handleInboundEmail(email({ text: "Not interested, thanks." }));
    expect((await svc.getRecord(A, "INV-005"))!.status).toBe("CONFIRMED");
    expect((await svc.getRecord(B, "INV-005"))!.status).toBe("DECLINED");
  });
});

describe("matching evidence", () => {
  it("the reply address wins even when the subject was changed", async () => {
    const { svc, A } = await twoCampaigns();
    const res = await svc.handleInboundEmail(email({ subject: "quick question", text: "Could you do ₹10,000?", to: to(A, "INV-005") }));
    expect(res).toMatchObject({ processed: [{ campaignId: A, inviteId: "INV-005" }] });
  });

  it("a reply address match from a different sender goes to review", async () => {
    const { svc, A } = await twoCampaigns();
    const res = await svc.handleInboundEmail(email({ from: "manager.of.arjun@agency.example", to: to(A, "INV-005"), text: "Yes he's in" }));
    expect(res).toMatchObject({ processed: [], needsReview: [{ reason: expect.stringContaining("not INV-005's creator address") }] });
  });

  it("sender alone matches only when they have exactly one open invitation", async () => {
    const { svc, A, B } = await twoCampaigns();
    // Arjun has INV-005 open in A and B → ambiguous
    const first = await svc.handleInboundEmail(email({ subject: "hello", text: "Not interested" }));
    expect(first).toMatchObject({ processed: [], needsReview: [{ reason: expect.stringContaining("does not say which") }] });
    // Close A's, now B's is his only open invitation
    await svc.handleReply(A, "INV-005", { body: "Yes, count me in" });
    const second = await svc.handleInboundEmail(email({ subject: "hello", text: "Not interested" }));
    expect(second).toMatchObject({ processed: [{ campaignId: B, inviteId: "INV-005", summary: expect.stringContaining("matched by sender") }] });
  });

  it("out-of-office replies are ignored by subject even without auto-reply headers", async () => {
    const { svc, A } = await twoCampaigns();
    const res = await svc.handleInboundEmail(email({ subject: "Out of Office: [INV-005] Glowleaf Creator Collaboration", to: to(A, "INV-005"), text: "I'm away until Monday." }));
    expect(res).toMatchObject({ processed: [], needsReview: [], skipped: [{ reason: "automatic reply (out of office)" }] });
    expect((await svc.getRecord(A, "INV-005"))!.clarificationsSent).toBe(0);
  });
});

describe("opt-outs are always honoured", () => {
  it("an unmatched opt-out from a known creator stops email on every one of their invitations", async () => {
    const { svc, mailer, A, B } = await twoCampaigns();
    const before = mailer.sent.length;
    const res = await svc.handleInboundEmail(email({ subject: "please", text: "Please stop emailing me." }));
    expect(res).toMatchObject({ needsReview: [] });
    expect((await svc.getRecord(A, "INV-005"))!.optedOut).toBe(true);
    expect((await svc.getRecord(B, "INV-005"))!.optedOut).toBe(true);
    expect(mailer.sent.length).toBe(before); // no acknowledgement email
  });

  it("a late opt-out after a final status is recorded via the reply address", async () => {
    const { svc, A } = await twoCampaigns();
    await svc.handleReply(A, "INV-005", { body: "Yes, count me in" });
    await svc.handleInboundEmail(email({ to: to(A, "INV-005"), text: "Actually, unsubscribe me." }));
    expect(await svc.getRecord(A, "INV-005")).toMatchObject({ status: "CONFIRMED", optedOut: true });
  });
});

describe("needs-review queue", () => {
  it("assigning an item processes it as that creator's reply, once", async () => {
    const { svc, mailer, A, B } = await twoCampaigns();
    await svc.handleInboundEmail(email({ text: "Could you do ₹10,000?" }));
    const [item] = await svc.listReviewItems();
    const res = await svc.assignReviewItem(item.id, { campaignId: A, inviteId: "INV-005" });
    expect(res.record).toMatchObject({ status: "CONFIRMED", negotiatedFee: 10000 });
    expect((await svc.getRecord(B, "INV-005"))!.status).toBe("PENDING");
    expect(await svc.listReviewItems()).toHaveLength(0);
    await expect(svc.assignReviewItem(item.id, { campaignId: B, inviteId: "INV-005" })).rejects.toThrow(/already assigned/);
    expect(mailer.sent.filter((e) => e.kind === "CONFIRMATION")).toHaveLength(1);
  });

  it("dismissing removes it from the list without touching any invitation", async () => {
    const { svc, A } = await twoCampaigns();
    await svc.handleInboundEmail(email({ from: "random@spam.example", subject: "hi", text: "buy followers" }));
    const [item] = await svc.listReviewItems();
    await svc.dismissReviewItem(item.id);
    expect(await svc.listReviewItems()).toHaveLength(0);
    expect((await svc.getRecord(A, "INV-005"))!.messages.filter((m) => m.direction === "INBOUND")).toHaveLength(0);
  });

  it("the same unmatched email delivered twice creates one review item", async () => {
    const { svc } = await twoCampaigns();
    const e = email({ from: "random@spam.example", subject: "hi", text: "hello" });
    await svc.handleInboundEmail(e);
    const again = await svc.handleInboundEmail(e);
    expect(again).toMatchObject({ alreadyProcessed: 1 });
    expect(await svc.listReviewItems()).toHaveLength(1);
  });

  it("assigning to an invitation that does not exist is refused", async () => {
    const { svc, A } = await twoCampaigns();
    await svc.handleInboundEmail(email({ from: "random@spam.example", subject: "hi", text: "hello" }));
    const [item] = await svc.listReviewItems();
    await expect(svc.assignReviewItem(item.id, { campaignId: A, inviteId: "INV-404" })).rejects.toThrow(/not found/);
  });
});

describe("reply address helpers", () => {
  it("builds a per-invitation address and reads the token back", () => {
    const addr = replyAddressFor(BASE, "CMP-1:INV-001");
    expect(addr).toMatch(/^replies-[0-9a-f]{12}@abc\.resend\.app$/);
    expect(tokenFromAddress(addr)).toBe(replyToken("CMP-1:INV-001"));
    expect(replyAddressFor(BASE, "CMP-1:INV-001")).toBe(addr); // deterministic
    expect(replyAddressFor(BASE, "CMP-1:INV-002")).not.toBe(addr);
    expect(tokenFromAddress(BASE)).toBeNull();
  });
});
