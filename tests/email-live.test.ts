/** Real-email pieces tested without Resend: a fake client records exactly what would be sent. */
import { describe, expect, it, vi } from "vitest";
import { extractInviteId, isAutomated, sameMailbox, stripQuotedReply, type InboundEmail } from "@/lib/domain/inbound";
import { threadRootId } from "@/lib/domain/mail-ids";
import { buildWorkbookBytes, sampleSheets } from "@/lib/domain/sample-workbook";
import type { EmailMessage } from "@/lib/domain/types";
import { loadConfig } from "@/lib/config";
import { checkAdmin } from "@/lib/server/admin";
import { SimulatedInterpreter, type Mailer } from "@/lib/server/adapters";
import { isAllowed, parseAllowlist } from "@/lib/server/allowlist";
import type { InboxReader } from "@/lib/server/inbox";
import { bareAddress, ResendInbox, ResendMailer, toInboundEmail, type ResendClient } from "@/lib/server/resend-email";
import { CampaignService } from "@/lib/server/service";
import { MemoryRepository } from "@/lib/server/store/memory-store";

// ---------------------------------------------------------------- Resend sender

type Fn = (...args: unknown[]) => unknown;

function fakeResend(over: Partial<{ send: unknown; get: unknown; list: unknown; verify: unknown }> = {}) {
  const send = vi.fn((over.send ?? (async () => ({ data: { id: "re_123" }, error: null }))) as Fn);
  const get = vi.fn((over.get ?? (async () => ({ data: null, error: { message: "not found" } }))) as Fn);
  const list = vi.fn((over.list ?? (async () => ({ data: { object: "list", has_more: false, data: [] }, error: null }))) as Fn);
  const verify = vi.fn((over.verify ?? (() => ({ type: "email.received", data: { email_id: "in_1" } }))) as Fn);
  const client = { emails: { send, receiving: { get, list } }, webhooks: { verify } } as unknown as ResendClient;
  return { client, send, get, list, verify };
}
const email = (over: Partial<EmailMessage> = {}): EmailMessage => ({
  id: "INV-001-1",
  direction: "OUTBOUND",
  audience: "CREATOR",
  kind: "INITIAL_OFFER",
  from: "x",
  to: "aanya@example.com",
  subject: "[INV-001] Glowleaf Creator Collaboration",
  body: "Hi Aanya,\n\nFee offered: ₹12,000",
  sentAt: "2027-01-01T00:00:00Z",
  idempotencyKey: "CMP-1:INV-001:1:INITIAL_OFFER",
  threadId: "CMP-1:INV-001",
  ...over,
});

describe("ResendMailer", () => {
  it("sends plain text from the configured sender, with replies going to the receiving address", async () => {
    const { client, send } = fakeResend();
    const m = new ResendMailer({ client, from: "Glowleaf Partnerships <onboarding@resend.dev>", replyTo: "replies@abc.resend.app" });
    expect(await m.send(email())).toEqual({ providerId: "re_123" });
    const [payload, options] = send.mock.calls[0] as unknown as [Record<string, unknown>, Record<string, unknown>];
    expect(payload).toMatchObject({
      from: "Glowleaf Partnerships <onboarding@resend.dev>",
      to: "aanya@example.com",
      subject: "[INV-001] Glowleaf Creator Collaboration",
      text: "Hi Aanya,\n\nFee offered: ₹12,000",
      replyTo: "replies@abc.resend.app",
      headers: { "X-Glowleaf-Key": "CMP-1:INV-001:1:INITIAL_OFFER" },
    });
    expect(options).toEqual({ idempotencyKey: "CMP-1:INV-001:1:INITIAL_OFFER" }); // Resend-side duplicate protection
  });

  it("throws Resend's error so the outbox retries later", async () => {
    const { client } = fakeResend({ send: async () => ({ data: null, error: { message: "You can only send testing emails to your own email address" } }) });
    await expect(new ResendMailer({ client, from: "a@b.c" }).send(email())).rejects.toThrow(/own email address/);
  });

  it("refuses addresses outside EMAIL_ALLOWLIST without calling Resend", async () => {
    const { client, send } = fakeResend();
    const m = new ResendMailer({ client, from: "a@b.c", allowlist: parseAllowlist("me@gmail.com, @glowleaf.in") });
    await expect(m.send(email({ to: "stranger@example.com" }))).rejects.toThrow(/not in EMAIL_ALLOWLIST/);
    expect(send).not.toHaveBeenCalled();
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

describe("Resend inbound", () => {
  const received = {
    object: "email" as const,
    id: "in_1",
    to: ["replies@abc.resend.app"],
    from: "Aanya Mehra <Aanya.Mehra@example.com>",
    created_at: "2027-01-02T10:00:00Z",
    subject: "Re: [INV-001] Glowleaf Creator Collaboration",
    bcc: null,
    cc: null,
    reply_to: null,
    received_for: ["replies@abc.resend.app"],
    html: null,
    text: "Could you do 14k?\n\nOn Mon, Glowleaf wrote:\n> Fee offered",
    headers: { "In-Reply-To": "<x@resend.dev>", References: "<a@r> <b@r>", "Auto-Submitted": "no" },
    message_id: "<CAF123@mail.gmail.com>",
    attachments: [],
  };

  it("maps a received Resend email to the app's inbound format", () => {
    expect(toInboundEmail(received)).toMatchObject({
      messageId: "<CAF123@mail.gmail.com>",
      from: "aanya.mehra@example.com",
      subject: "Re: [INV-001] Glowleaf Creator Collaboration",
      inReplyTo: "<x@resend.dev>",
      references: ["<a@r>", "<b@r>"],
    });
    expect(toInboundEmail({ ...received, text: null, html: "<p>Yes<br>works</p>" }).text).toContain("Yes\nworks");
    expect(bareAddress("Name <A@B.com>")).toBe("a@b.com");
  });

  it("lists recent emails but only downloads ones not processed yet", async () => {
    const { client, get, list } = fakeResend({
      list: async () => ({ data: { object: "list", has_more: false, data: [{ id: "in_2", message_id: "<new>" }, { id: "in_1", message_id: "<old>" }] }, error: null }),
      get: async (id: string) => ({ data: { ...received, id, message_id: id === "in_2" ? "<new>" : "<old>" }, error: null }),
    });
    const out = await new ResendInbox(client).fetchSince(new Date("2027-01-01"), 50, new Set(["<old>"]));
    expect(out.map((e) => e.messageId)).toEqual(["<new>"]);
    expect(get).toHaveBeenCalledTimes(1);
    expect((list.mock.calls[0] as unknown as [{ startDate: string }])[0].startDate).toBe("2027-01-01T00:00:00.000Z");
  });

  it("rejects webhook calls without signature headers, and passes signed ones to Resend's verifier", () => {
    const { client, verify } = fakeResend();
    const inbox = new ResendInbox(client);
    expect(() => inbox.verifyWebhook("{}", { id: null, timestamp: "1", signature: "s" }, "whsec_x")).toThrow(/signature headers/);
    inbox.verifyWebhook("{}", { id: "i", timestamp: "1", signature: "s" }, "whsec_x");
    expect(verify).toHaveBeenCalledWith({ payload: "{}", headers: { id: "i", timestamp: "1", signature: "s" }, webhookSecret: "whsec_x" });
  });

  it("real email turns on only with SIMULATION_MODE=false plus a Resend key and sender", () => {
    expect(loadConfig({ RESEND_API_KEY: "re_x", EMAIL_FROM: "a@b.c" }).email.mode).toBe("simulation");
    expect(loadConfig({ SIMULATION_MODE: "false", RESEND_API_KEY: "re_x" }).email.mode).toBe("simulation");
    expect(loadConfig({ SIMULATION_MODE: "false", RESEND_API_KEY: "re_x", EMAIL_FROM: "a@b.c", EMAIL_REPLY_TO: "r@x.resend.app" }).email).toEqual({
      mode: "live",
      from: "a@b.c",
      replyTo: "r@x.resend.app",
    });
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
  async fetchSince(_since: Date, _limit: number, skip: Set<string> = new Set()) {
    return this.emails.filter((e) => !skip.has(e.messageId));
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
    const second = await svc.pollInbox(); // same email still in the inbox: not even downloaded again
    expect(second).toMatchObject({ checked: 0, processed: [] });
    const viaWebhook = await svc.handleInboundEmail(msg({})); // webhook retry of the same email
    expect(viaWebhook).toMatchObject({ processed: [], alreadyProcessed: 1 });
    expect(mailer.sent.length).toBe(sentBefore);
    expect((await svc.getRecord(cid, "INV-001"))!.decisions.filter((d) => d.rule.startsWith("IGNORED"))).toHaveLength(0);
  });

  it("matches replies by email thread when the subject was changed (if the thread ID is known)", async () => {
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

  it("the webhook path processes a single email the same way", async () => {
    const { svc } = await liveSetup();
    expect(await svc.handleInboundEmail(msg({ text: "I'd need a 3-month exclusivity clause." }))).toMatchObject({
      processed: [{ inviteId: "INV-001", rule: "R13_ESCALATE" }],
    });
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

