import { describe, expect, it } from "vitest";
import { createRecord, step, type EngineEvent } from "@/lib/domain/engine";
import { buildSummaryEmails, isCampaignComplete, SUMMARY_SUBJECT, summaryBody, summaryLine } from "@/lib/domain/report";
import { buildWorkbookBytes, sampleSheets } from "@/lib/domain/sample-workbook";
import type { Creator, EmailMessage, Invitation, InvitationRecord, ReplyIntent } from "@/lib/domain/types";
import { SimulatedInterpreter, type Mailer } from "@/lib/server/adapters";
import { CampaignService } from "@/lib/server/service";
import { MemoryRepository } from "@/lib/server/store/memory-store";

const LINE_RE = /^INV-\d{3} \| (CONFIRMED|DECLINED|NO_RESPONSE|ESCALATED) \| (\d+|-)$/;

// ---------------------------------------------------------------- pure formatter

let minute = 0;
const ctx = () => ({ now: new Date(Date.parse("2027-01-01T09:00:00Z") + ++minute * 60_000).toISOString(), brandEmail: "b@glowleaf.example.com" });
function rec(n: number, events: (ReplyIntent | "TIMEOUT" | [ReplyIntent, number])[], manager = "manager@glowleaf.example.com"): InvitationRecord {
  const c: Creator = { creatorId: `CR-${n}`, name: `C${n}`, email: `c${n}@example.com`, niche: "Skincare", standardFee: 12000, maxFee: 15000 };
  const inv: Invitation = { inviteId: `INV-${String(n).padStart(3, "0")}`, creatorId: c.creatorId, campaign: "Glow", product: "Serum", deliverables: "1 Reel", postingDeadline: "2027-01-15", managerEmail: manager };
  let r = step(createRecord("CMP-T", c, inv, ctx().now), { type: "START" }, ctx()).record;
  events.forEach((e, i) => {
    const ev: EngineEvent =
      e === "TIMEOUT"
        ? { type: "NO_REPLY_TIMEOUT" }
        : { type: "REPLY", messageId: `${n}-${i}`, body: "", interpretation: { intent: Array.isArray(e) ? e[0] : e, requested_fee: Array.isArray(e) ? e[1] : null, reason: "", confidence: 0.95 } };
    r = step(r, ev, ctx()).record;
  });
  return r;
}

describe("summary formatting (required case 20)", () => {
  const records = [
    rec(1, ["ACCEPT"]), // CONFIRMED 12000
    rec(2, ["REJECT"]), // DECLINED
    rec(3, ["TIMEOUT", "TIMEOUT"]), // NO_RESPONSE
    rec(4, ["REQUEST_EXCLUSIVITY"]), // ESCALATED
    rec(5, [["COUNTEROFFER", 14500]]), // CONFIRMED 14500 (negotiated)
    rec(6, ["OPT_OUT"]), // DECLINED
  ];

  it("produces exactly the brief's example format", () => {
    expect(summaryBody(records)).toBe(
      ["INV-001 | CONFIRMED | 12000", "INV-002 | DECLINED | -", "INV-003 | NO_RESPONSE | -", "INV-004 | ESCALATED | -", "INV-005 | CONFIRMED | 14500", "INV-006 | DECLINED | -"].join("\n"),
    );
  });

  it("has exactly one line per invitation, nothing else, and every line matches the pattern", () => {
    const lines = summaryBody(records).split("\n");
    expect(lines).toHaveLength(records.length);
    for (const l of lines) expect(l).toMatch(LINE_RE);
    expect(summaryBody(records).endsWith("\n")).toBe(false);
  });

  it("uses the final agreed fee as a plain integer (no ₹, commas or decimals)", () => {
    const r = { ...rec(7, ["ACCEPT"]), negotiatedFee: 13499.6 };
    expect(summaryLine(r)).toBe("INV-007 | CONFIRMED | 13500");
  });

  it("is only complete when every invitation is final", () => {
    expect(isCampaignComplete(records)).toBe(true);
    expect(isCampaignComplete([...records, rec(8, ["UNCLEAR"])])).toBe(false); // NEGOTIATING
    expect(isCampaignComplete([...records, rec(9, [])])).toBe(false); // PENDING
    expect(isCampaignComplete([])).toBe(false);
  });

  it("builds one email with the exact subject, addressed to the manager", () => {
    const emails = buildSummaryEmails("CMP-T", records, "b@glowleaf.example.com", "2027-01-02T00:00:00Z");
    expect(emails).toHaveLength(1);
    expect(emails[0]).toMatchObject({ subject: "Creator outreach summary", to: "manager@glowleaf.example.com", kind: "SUMMARY", audience: "MANAGER" });
    expect(emails[0].body).toBe(summaryBody(records));
    expect(SUMMARY_SUBJECT).toBe("Creator outreach summary");
  });

  it("with two managers, each gets one email covering only their invitations", () => {
    const mixed = [rec(1, ["ACCEPT"], "a@glowleaf.example.com"), rec(2, ["REJECT"], "b@glowleaf.example.com"), rec(3, ["OPT_OUT"], "A@glowleaf.example.com")];
    const emails = buildSummaryEmails("CMP-T", mixed, "x@glowleaf.example.com", "2027-01-02T00:00:00Z");
    expect(emails.map((e) => [e.to, e.body])).toEqual([
      ["a@glowleaf.example.com", "INV-001 | CONFIRMED | 12000\nINV-003 | DECLINED | -"],
      ["b@glowleaf.example.com", "INV-002 | DECLINED | -"],
    ]);
    expect(new Set(emails.map((e) => e.idempotencyKey)).size).toBe(2);
  });
});

// ---------------------------------------------------------------- end to end through the service

class RecordingMailer implements Mailer {
  readonly mode = "simulation" as const;
  sent: EmailMessage[] = [];
  async send(e: EmailMessage) {
    this.sent.push(e);
    return { providerId: `p${this.sent.length}` };
  }
  summaries() {
    return this.sent.filter((e) => e.kind === "SUMMARY");
  }
}

async function setup(managerFor?: (i: number) => string) {
  const sheets = sampleSheets();
  if (managerFor) sheets.Invitations = sheets.Invitations.map((row, i) => (i === 0 ? row : [...row.slice(0, 6), managerFor(i)]));
  const mailer = new RecordingMailer();
  let t = Date.parse("2027-01-01T09:00:00Z");
  const svc = new CampaignService(new MemoryRepository(), mailer, new SimulatedInterpreter(), {
    brandEmail: "partnerships@glowleaf.example.com",
    followUpWaitMs: 1,
    allowInjectedInterpretation: true,
    now: () => new Date((t += 1000)).toISOString(),
  });
  const s = await svc.startCampaign(buildWorkbookBytes(sheets), "k");
  if (!s.ok) throw new Error("start failed");
  return { svc, mailer, cid: s.campaign.id, ids: s.campaign.inviteIds };
}
const say = (intent: ReplyIntent, fee: number | null = null) => ({ body: "x", interpretation: { intent, requested_fee: fee, reason: "", confidence: 0.95 } });

describe("summary delivery", () => {
  it("is not sent while any invitation is open, then sent exactly once when the last one resolves", async () => {
    const { svc, mailer, cid, ids } = await setup();
    for (const id of ids.slice(0, -1)) await svc.handleReply(cid, id, say("ACCEPT"));
    expect(mailer.summaries()).toHaveLength(0);
    const before = await svc.getReport(cid);
    expect(before).toMatchObject({ complete: false, remaining: ["INV-012"], emails: [] });

    await svc.handleReply(cid, "INV-012", say("REQUEST_AD_USAGE_RIGHTS"));
    expect(mailer.summaries()).toHaveLength(1);
    const email = mailer.summaries()[0];
    expect(email.subject).toBe("Creator outreach summary");
    expect(email.to).toBe("brand.manager@glowleaf.example.com");
    const lines = email.body.split("\n");
    expect(lines).toHaveLength(12);
    expect(lines[0]).toBe("INV-001 | CONFIRMED | 12000");
    expect(lines[11]).toBe("INV-012 | ESCALATED | -");
    lines.forEach((l) => expect(l).toMatch(LINE_RE));

    const view = (await svc.getCampaignView(cid))!;
    expect(view.campaign.status).toBe("COMPLETED");
    const after = await svc.getReport(cid);
    expect(after).toMatchObject({ complete: true, remaining: [] });
    expect(after!.emails[0]).toMatchObject({ status: "SENT", to: "brand.manager@glowleaf.example.com" });
  });

  it("reflects every final status and negotiated fees correctly", async () => {
    const { svc, mailer, cid } = await setup();
    await svc.runDemo(cid);
    const body = mailer.summaries()[0].body;
    expect(body).toContain("INV-001 | CONFIRMED | 12000");
    expect(body).toContain("INV-003 | CONFIRMED | 18000"); // accepted max counter
    expect(body).toContain("INV-004 | DECLINED | -");
    expect(body).toContain("INV-005 | ESCALATED | -");
    expect(body).toContain("INV-009 | DECLINED | -"); // opted out
    expect(body).toContain("INV-010 | NO_RESPONSE | -");
    const view = (await svc.getCampaignView(cid))!;
    for (const r of view.records) expect(body).toContain(summaryLine(r));
  });

  it("is never sent twice: replies after completion, retries and explicit sends do nothing", async () => {
    const { svc, mailer, cid, ids } = await setup();
    for (const id of ids) await svc.handleReply(cid, id, say("REJECT"));
    expect(mailer.summaries()).toHaveLength(1);
    await svc.handleReply(cid, "INV-001", say("ACCEPT")); // late reply to a final invitation
    await svc.handleTimeout(cid, "INV-002");
    await svc.sendReport(cid);
    await svc.sendReport(cid);
    await svc.runDemo(cid);
    expect(mailer.summaries()).toHaveLength(1);
  });

  it("is sent once even when the last two invitations resolve at the same moment", async () => {
    const { svc, mailer, cid, ids } = await setup();
    for (const id of ids.slice(0, -2)) await svc.handleReply(cid, id, say("ACCEPT"));
    await Promise.all([svc.handleReply(cid, ids.at(-2)!, say("REJECT")), svc.handleReply(cid, ids.at(-1)!, say("REJECT"))]);
    expect(mailer.summaries()).toHaveLength(1);
    expect(mailer.summaries()[0].body.split("\n")).toHaveLength(12);
  });

  it("explicit send before completion sends nothing and lists what is still open", async () => {
    const { svc, mailer, cid } = await setup();
    await svc.handleReply(cid, "INV-001", say("ACCEPT"));
    const r = await svc.sendReport(cid);
    expect(r.complete).toBe(false);
    expect(r.remaining).toHaveLength(11);
    expect(mailer.summaries()).toHaveLength(0);
  });

  it("sends one summary per manager when the workbook names several", async () => {
    const { svc, mailer, cid, ids } = await setup((i) => (i % 2 ? "north@glowleaf.example.com" : "south@glowleaf.example.com"));
    for (const id of ids) await svc.handleReply(cid, id, say("ACCEPT"));
    const s = mailer.summaries();
    expect(s.map((e) => e.to).sort()).toEqual(["north@glowleaf.example.com", "south@glowleaf.example.com"]);
    expect(s.reduce((n, e) => n + e.body.split("\n").length, 0)).toBe(12);
  });

  it("escalation emails go to the manager with every required section", async () => {
    const { svc, mailer, cid } = await setup();
    await svc.handleReply(cid, "INV-004", { body: "Love it! But I'd need the Reel to be exclusive to Glowleaf for 60 days." });
    const esc = mailer.sent.find((e) => e.kind === "ESCALATION")!;
    expect(esc.subject).toBe("ESCALATION [INV-004]");
    expect(esc.to).toBe("brand.manager@glowleaf.example.com");
    for (const part of ["Ishita Kapoor", "Monsoon Glow 2027", "INV-004", "exclusive to Glowleaf for 60 days", "Reason for escalation", "Decision required", "Conversation history"]) {
      expect(esc.body).toContain(part);
    }
    expect((await svc.getRecord(cid, "INV-004"))!.negotiatedFee).toBeNull(); // terms not agreed automatically
  });
});
