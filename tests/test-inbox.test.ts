/**
 * Test inbox mode (EMAIL_REDIRECT_TO): every email is delivered to one tester address, and the tester's
 * replies count as the creator's, but only on strong evidence (reply address or thread).
 */
import { describe, expect, it, vi } from "vitest";
import { loadConfig } from "@/lib/config";
import type { InboundEmail } from "@/lib/domain/inbound";
import { replyAddressFor, threadRootId } from "@/lib/domain/mail-ids";
import { buildWorkbookBytes, sampleSheets } from "@/lib/domain/sample-workbook";
import type { EmailMessage } from "@/lib/domain/types";
import { SimulatedInterpreter, type Mailer } from "@/lib/server/adapters";
import { parseAllowlist } from "@/lib/server/allowlist";
import { redirectNote, ResendMailer, type ResendClient } from "@/lib/server/resend-email";
import { CampaignService } from "@/lib/server/service";
import { MemoryRepository } from "@/lib/server/store/memory-store";

const TESTER = "tester@school.example";
type Fn = (...a: unknown[]) => unknown;

function fakeResend() {
  const send = vi.fn((async () => ({ data: { id: "re_1" }, error: null })) as Fn);
  const client = { emails: { send, receiving: { get: vi.fn(), list: vi.fn() } }, webhooks: { verify: vi.fn() } } as unknown as ResendClient;
  return { client, send };
}
const outgoing = (over: Partial<EmailMessage> = {}): EmailMessage => ({
  id: "INV-001-1",
  direction: "OUTBOUND",
  audience: "CREATOR",
  kind: "INITIAL_OFFER",
  from: "x",
  to: "aanya.mehra@example.com",
  subject: "[INV-001] Glowleaf Creator Collaboration",
  body: "Hi Aanya,\n\nFee offered: ₹12,000",
  sentAt: "2027-01-01T00:00:00Z",
  idempotencyKey: "CMP-1:INV-001:1:INITIAL_OFFER",
  threadId: "CMP-1:INV-001",
  ...over,
});

describe("sending in test inbox mode", () => {
  it("delivers to the tester, keeps the subject, and names the real recipient at the top", async () => {
    const { client, send } = fakeResend();
    await new ResendMailer({ client, from: "a@b.c", redirectTo: TESTER }).send(outgoing());
    const payload = send.mock.calls[0][0] as { to: string; subject: string; text: string };
    expect(payload.to).toBe(TESTER);
    expect(payload.subject).toBe("[INV-001] Glowleaf Creator Collaboration");
    expect(payload.text.startsWith(redirectNote("aanya.mehra@example.com"))).toBe(true);
    expect(payload.text).toContain("Fee offered: ₹12,000");
  });

  it("adds no note when the email was already meant for the tester", async () => {
    const { client, send } = fakeResend();
    await new ResendMailer({ client, from: "a@b.c", redirectTo: TESTER }).send(outgoing({ to: TESTER, body: "INV-001 | CONFIRMED | 12000" }));
    expect((send.mock.calls[0][0] as { text: string }).text).toBe("INV-001 | CONFIRMED | 12000");
  });

  it("the allowlist checks the address actually emailed, so creators outside it still reach the tester", async () => {
    const { client, send } = fakeResend();
    await new ResendMailer({ client, from: "a@b.c", redirectTo: TESTER, allowlist: parseAllowlist(TESTER) }).send(outgoing());
    expect(send).toHaveBeenCalledOnce();
  });

  it("is read from EMAIL_REDIRECT_TO", () => {
    expect(loadConfig({ EMAIL_REDIRECT_TO: "  Tester@School.example " }).email.redirectTo).toBe(TESTER);
    expect(loadConfig({}).email.redirectTo).toBeNull();
  });
});

class Outbox implements Mailer {
  readonly mode = "live" as const;
  sent: EmailMessage[] = [];
  async send(e: EmailMessage) {
    this.sent.push(e);
    return { providerId: e.id };
  }
}
async function service(testInbox?: string) {
  let t = Date.parse("2027-01-01T09:00:00Z");
  const svc = new CampaignService(new MemoryRepository(), new Outbox(), new SimulatedInterpreter(), {
    brandEmail: "partnerships@glowleaf.example.com",
    followUpWaitMs: 1,
    allowInjectedInterpretation: false,
    testInbox,
    now: () => new Date((t += 1000)).toISOString(),
  });
  const s = await svc.startCampaign(buildWorkbookBytes(sampleSheets()), "k");
  if (!s.ok) throw new Error("start failed");
  return { svc, cid: s.campaign.id };
}
let n = 0;
const reply = (over: Partial<InboundEmail>): InboundEmail => ({
  messageId: `<t${++n}@mail.example>`,
  from: TESTER,
  subject: "Re: [INV-001] Glowleaf Creator Collaboration",
  text: "Yes, count me in!",
  date: "2027-01-02T10:00:00Z",
  ...over,
});

describe("replies in test inbox mode", () => {
  it("a tester reply sent to the invitation's reply address drives the negotiation", async () => {
    const { svc, cid } = await service(TESTER);
    const res = await svc.handleInboundEmail(reply({ to: [replyAddressFor("replies@abc.resend.app", `${cid}:INV-001`)] }));
    expect(res).toMatchObject({ processed: [{ campaignId: cid, inviteId: "INV-001" }] });
    expect((await svc.getRecord(cid, "INV-001"))!).toMatchObject({ status: "CONFIRMED", negotiatedFee: 12000 });
  });

  it("a tester reply in the invitation's email thread also counts", async () => {
    const { svc, cid } = await service(TESTER);
    await svc.handleInboundEmail(reply({ inReplyTo: threadRootId(`${cid}:INV-002`), subject: "Re: hi", text: "Not interested, thanks." }));
    expect((await svc.getRecord(cid, "INV-002"))!.status).toBe("DECLINED");
  });

  it("a tester email with only an [INV-ID] in the subject is not guessed: it goes to review", async () => {
    const { svc, cid } = await service(TESTER);
    const res = await svc.handleInboundEmail(reply({}));
    expect("processed" in res ? res.processed : []).toHaveLength(0);
    expect((await svc.getRecord(cid, "INV-001"))!.status).toBe("PENDING");
    expect((await svc.listReviewItems()).length).toBe(1);
  });

  it("without test inbox mode, the same tester reply is treated as an impostor and sent to review", async () => {
    const { svc, cid } = await service(undefined);
    await svc.handleInboundEmail(reply({ to: [replyAddressFor("replies@abc.resend.app", `${cid}:INV-001`)] }));
    expect((await svc.getRecord(cid, "INV-001"))!.status).toBe("PENDING");
    expect((await svc.listReviewItems()).length).toBe(1);
  });
});
