/** Real-email pieces tested without Gmail: nodemailer's stream transport builds the exact email it would send. */
import nodemailer, { type SendMailOptions } from "nodemailer";
import { describe, expect, it } from "vitest";
import { extractInviteId, isAutomated, sameMailbox, stripQuotedReply, type InboundEmail } from "@/lib/domain/inbound";
import { messageIdFor, threadRootId } from "@/lib/domain/mail-ids";
import { buildWorkbookBytes, sampleSheets } from "@/lib/domain/sample-workbook";
import type { EmailMessage } from "@/lib/domain/types";
import { checkAdmin } from "@/lib/server/admin";
import { SimulatedInterpreter, type Mailer } from "@/lib/server/adapters";
import { GmailMailer, isAllowed, parseAllowlist } from "@/lib/server/gmail-mailer";
import type { InboxReader } from "@/lib/server/imap-inbox";
import { CampaignService } from "@/lib/server/service";
import { MemoryRepository } from "@/lib/server/store/memory-store";

// ---------------------------------------------------------------- Gmail sender

function streamMailer(allowlist: string[] = []) {
  const transport = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "unix" });
  return new GmailMailer({ user: "glowleaf.partnerships@gmail.com", appPassword: "x", allowlist, transport });
}
const email = (over: Partial<EmailMessage>): EmailMessage => ({
  id: "INV-001-1",
  direction: "OUTBOUND",
  audience: "CREATOR",
  kind: "INITIAL_OFFER",
  from: "glowleaf.partnerships@gmail.com",
  to: "aanya@example.com",
  subject: "[INV-001] Glowleaf Creator Collaboration",
  body: "Hi Aanya,\n\nFee offered: ₹12,000",
  sentAt: "2027-01-01T00:00:00Z",
  idempotencyKey: "CMP-1:INV-001:1:INITIAL_OFFER",
  threadId: "CMP-1:INV-001",
  ...over,
});
async function render(m: GmailMailer, e: EmailMessage) {
  // GmailMailer returns the providerId; to see the raw email we send through the same transport ourselves.
  const transport = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "unix" });
  const spy = new GmailMailer({ user: "glowleaf.partnerships@gmail.com", appPassword: "x", transport });
  let raw = "";
  const orig = transport.sendMail.bind(transport);
  transport.sendMail = (async (opts: SendMailOptions) => {
    const info = await orig(opts);
    raw = (info as unknown as { message: Buffer }).message.toString("utf8");
    return info;
  }) as typeof transport.sendMail;
  await spy.send(e);
  await m.send(e); // the real instance must also succeed
  return raw;
}

describe("GmailMailer", () => {
  it("sends the initial offer as the start of a conversation, from the Glowleaf address", async () => {
    const raw = await render(streamMailer(), email({}));
    expect(raw).toMatch(/^From: Glowleaf Partnerships <glowleaf\.partnerships@gmail\.com>$/m);
    expect(raw).toMatch(/^To: aanya@example\.com$/m);
    expect(raw).toMatch(/^Subject: \[INV-001\] Glowleaf Creator Collaboration$/m);
    expect(raw).toContain(`Message-ID: ${threadRootId("CMP-1:INV-001")}`);
    expect(raw).not.toMatch(/^In-Reply-To:/m);
    expect(raw).toMatch(/^X-Glowleaf-Key: CMP-1:INV-001:1:INITIAL_OFFER$/m);
  });

  it("threads follow-ups under the initial offer", async () => {
    const raw = await render(streamMailer(), email({ kind: "COUNTER_AT_MAX", subject: "Re: [INV-001] Glowleaf Creator Collaboration", idempotencyKey: "CMP-1:INV-001:3:COUNTER_AT_MAX" }));
    expect(raw).toContain(`In-Reply-To: ${threadRootId("CMP-1:INV-001")}`);
    expect(raw).toContain(`References: ${threadRootId("CMP-1:INV-001")}`);
    expect(raw).toContain(`Message-ID: ${messageIdFor("CMP-1:INV-001:3:COUNTER_AT_MAX")}`);
  });

  it("the same email always gets the same Message-ID", () => {
    expect(messageIdFor("k")).toBe(messageIdFor("k"));
    expect(messageIdFor("k")).not.toBe(messageIdFor("k2"));
  });

  it("refuses addresses outside EMAIL_ALLOWLIST", async () => {
    const m = streamMailer(parseAllowlist("me@gmail.com, @glowleaf.in"));
    await expect(m.send(email({ to: "stranger@example.com" }))).rejects.toThrow(/not in EMAIL_ALLOWLIST/);
    await expect(m.send(email({ to: "me+cr-001@gmail.com" }))).resolves.toBeTruthy();
    await expect(m.send(email({ to: "brand@glowleaf.in" }))).resolves.toBeTruthy();
  });

  it("allowlist parsing and matching", () => {
    expect(parseAllowlist(" A@x.com,@Y.com  b@z.com ")).toEqual(["a@x.com", "@y.com", "b@z.com"]);
    expect(isAllowed("anyone@x.com", [])).toBe(true);
    expect(isAllowed("a+tag@x.com", ["a@x.com"])).toBe(true);
    expect(isAllowed("ab@x.com", ["a@x.com"])).toBe(false);
  });
});

// ---------------------------------------------------------------- inbound parsing

describe("inbound helpers", () => {
  it("extracts the invite ID from subjects", () => {
    expect(extractInviteId("Re: [INV-004] Glowleaf Creator Collaboration")).toBe("INV-004");
    expect(extractInviteId("RE: Fwd: [INV_12] hello")).toBe("INV_12");
    expect(extractInviteId("Hello there")).toBeNull();
  });

  it("treats Gmail plus-addresses as the same mailbox", () => {
    expect(sameMailbox("Me+cr-001@Gmail.com", "me@gmail.com")).toBe(true);
    expect(sameMailbox("me@gmail.com", "me@yahoo.com")).toBe(false);
    expect(sameMailbox("mee@gmail.com", "me@gmail.com")).toBe(false);
  });

  it.each([
    ["Gmail", "Sure, ₹14k works!\n\nOn Mon, 1 Dec 2026 at 10:00, Glowleaf Partnerships <g@gmail.com> wrote:\n> Hi Aanya,\n> Fee offered: ₹12,000", "Sure, ₹14k works!"],
    ["Gmail wrapped header", "Yes please.\n\nOn Mon, 1 Dec 2026 at 10:00, Glowleaf Partnerships <\ng@gmail.com> wrote:\n> old", "Yes please."],
    ["Outlook", "Not interested, thanks.\n\n-----Original Message-----\nFrom: Glowleaf\nSent: Monday", "Not interested, thanks."],
    ["iPhone", "Let me think\n\nSent from my iPhone", "Let me think"],
    ["inline quotes", "> Fee offered: ₹12,000\nI'd need 15k\n> Thanks", "I'd need 15k"],
  ])("strips quoted history (%s)", (_n, text, expected) => {
    expect(stripQuotedReply(text)).toBe(expected);
  });

  it("recognises auto-replies and bounces", () => {
    const base = { messageId: "m", subject: "Re: [INV-001] x", text: "Out of office", date: "2027-01-01T00:00:00Z" };
    expect(isAutomated({ ...base, from: "a@x.com", headers: { "Auto-Submitted": "auto-replied" } })).toMatch(/automatic/);
    expect(isAutomated({ ...base, from: "a@x.com", headers: { Precedence: "bulk" } })).toMatch(/bulk/);
    expect(isAutomated({ ...base, from: "mailer-daemon@googlemail.com" })).toMatch(/delivery failure/);
    expect(isAutomated({ ...base, from: "a@x.com", headers: { "Auto-Submitted": "no" } })).toBeNull();
  });
});

// ---------------------------------------------------------------- inbox → engine (end to end)

class FakeInbox implements InboxReader {
  emails: InboundEmail[] = [];
  async fetchSince() {
    return this.emails;
  }
}
class CountingMailer implements Mailer {
  readonly mode = "live" as const;
  sent: EmailMessage[] = [];
  async send(e: EmailMessage) {
    this.sent.push(e);
    return { providerId: e.id };
  }
}

async function liveSetup() {
  const inbox = new FakeInbox();
  const mailer = new CountingMailer();
  const svc = new CampaignService(new MemoryRepository(), mailer, new SimulatedInterpreter(), {
    brandEmail: "glowleaf.partnerships@gmail.com",
    followUpWaitMs: 1,
    allowInjectedInterpretation: false,
    inbox,
  });
  const s = await svc.startCampaign(buildWorkbookBytes(sampleSheets()), "k");
  if (!s.ok) throw new Error();
  const records = (await svc.getCampaignView(s.campaign.id))!.records;
  return { svc, inbox, mailer, cid: s.campaign.id, rec: (id: string) => records.find((r) => r.inviteId === id)! };
}
const msg = (over: Partial<InboundEmail>): InboundEmail => ({
  messageId: "<m1@mail.gmail.com>",
  from: "aanya.mehra@example.com",
  subject: "Re: [INV-001] Glowleaf Creator Collaboration",
  text: "Could you do ₹14,000?\n\nOn Mon, Glowleaf wrote:\n> Fee offered: ₹12,000",
  date: "2027-01-02T00:00:00Z",
  ...over,
});

describe("pollInbox", () => {
  it("turns a creator's email reply into a decision and a reply email, once", async () => {
    const { svc, inbox, mailer, cid } = await liveSetup();
    inbox.emails = [msg({})];
    const first = await svc.pollInbox();
    expect(first).toMatchObject({ checked: 1, processed: [{ inviteId: "INV-001", rule: "R3_ACCEPT_REQUESTED_WITHIN_MAX" }] });
    expect(mailer.sent.at(-1)).toMatchObject({ kind: "CONFIRMATION", to: "aanya.mehra@example.com" });
    const r = (await svc.getRecord(cid, "INV-001"))!;
    expect(r).toMatchObject({ status: "CONFIRMED", negotiatedFee: 14000 });
    expect(r.messages.find((m) => m.direction === "INBOUND")!.body).toBe("Could you do ₹14,000?"); // quoted text removed

    const sentBefore = mailer.sent.length;
    const second = await svc.pollInbox(); // same email still in the inbox
    expect(second).toMatchObject({ processed: [], alreadyProcessed: 1 });
    expect(mailer.sent.length).toBe(sentBefore);
    expect((await svc.getRecord(cid, "INV-001"))!.decisions.filter((d) => d.rule.startsWith("IGNORED"))).toHaveLength(0);
  });

  it("matches replies by email thread when the subject was changed", async () => {
    const { svc, inbox, cid } = await liveSetup();
    inbox.emails = [msg({ subject: "quick question", text: "Not interested, sorry.", inReplyTo: threadRootId(`${cid}:INV-001`) })];
    const res = await svc.pollInbox();
    expect(res).toMatchObject({ processed: [{ inviteId: "INV-001", rule: "R6_DECLINE_REJECTED" }] });
  });

  it("skips impostors, auto-replies, its own emails and unrelated mail", async () => {
    const { svc, inbox, mailer } = await liveSetup();
    const before = mailer.sent.length;
    inbox.emails = [
      msg({ messageId: "<a>", from: "attacker@evil.com", text: "Yes, ₹15,000 works" }),
      msg({ messageId: "<b>", headers: { "Auto-Submitted": "auto-replied" }, text: "I'm out of office" }),
      msg({ messageId: "<c>", from: "glowleaf.partnerships@gmail.com" }),
      msg({ messageId: "<d>", subject: "Your Amazon order", text: "shipped" }),
      msg({ messageId: "<e>", subject: "Re: [INV-999] x" }),
    ];
    const res = await svc.pollInbox();
    expect(res).toMatchObject({ checked: 5, processed: [] });
    if ("skipped" in res && Array.isArray(res.skipped)) {
      expect(res.skipped.map((s) => s.reason)).toEqual([
        "sender attacker@evil.com is not INV-001's creator",
        "automatic reply (Auto-Submitted)",
        "sent by Glowleaf itself",
        "not about an invitation in this campaign",
        "not about an invitation in this campaign",
      ]);
    }
    expect(mailer.sent.length).toBe(before);
  });

  it("accepts replies from a Gmail plus-address of the creator", async () => {
    const { svc, inbox } = await liveSetup();
    inbox.emails = [msg({ from: "aanya.mehra+anything@example.com", text: "Please remove me from your list." })];
    expect(await svc.pollInbox()).toMatchObject({ processed: [{ inviteId: "INV-001", rule: "R12_OPT_OUT" }] });
  });

  it("is a no-op in simulation mode", async () => {
    const svc = new CampaignService(new MemoryRepository(), new CountingMailer(), new SimulatedInterpreter(), {
      brandEmail: "b@x.com",
      followUpWaitMs: 1,
      allowInjectedInterpretation: true,
    });
    expect(await svc.pollInbox()).toEqual({ skipped: "Inbox reading is off in simulation mode." });
  });
});

// ---------------------------------------------------------------- admin password

describe("admin password guard", () => {
  it("is open while emails are simulated", () => {
    expect(checkAdmin(false, undefined, null)).toEqual({ ok: true });
  });
  it("fails closed when real email is on but no password is configured", () => {
    expect(checkAdmin(true, undefined, "anything")).toMatchObject({ ok: false, status: 503 });
    expect(checkAdmin(true, "  ", "anything")).toMatchObject({ ok: false, status: 503 });
  });
  it("requires the exact password when real email is on", () => {
    expect(checkAdmin(true, "s3cret-pass", null)).toMatchObject({ ok: false, status: 401 });
    expect(checkAdmin(true, "s3cret-pass", "wrong")).toMatchObject({ ok: false, status: 401 });
    expect(checkAdmin(true, "s3cret-pass", "s3cret-pass")).toEqual({ ok: true });
  });
});

