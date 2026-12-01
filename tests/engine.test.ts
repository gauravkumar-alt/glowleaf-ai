import { describe, expect, it } from "vitest";
import { createRecord, isFollowUpDue, MAX_CREATOR_EMAILS, step, type EngineEvent } from "@/lib/domain/engine";
import { normaliseInterpretation } from "@/lib/domain/interpretation";
import { REPLY_INTENTS, type Creator, type Invitation, type InvitationRecord, type ReplyIntent } from "@/lib/domain/types";

const BRAND = "partnerships@glowleaf.example.com";
const T0 = Date.parse("2027-01-01T09:00:00.000Z");
let clock = 0;
const ctx = () => ({ now: new Date(T0 + ++clock * 60_000).toISOString(), brandEmail: BRAND });

const creator = (over: Partial<Creator> = {}): Creator => ({
  creatorId: "CR-001",
  name: "Aanya Mehra",
  email: "aanya.mehra@example.com",
  niche: "Skincare",
  standardFee: 12000,
  maxFee: 15000,
  ...over,
});
const invitation = (over: Partial<Invitation> = {}): Invitation => ({
  inviteId: "INV-001",
  creatorId: "CR-001",
  campaign: "Monsoon Glow 2027",
  product: "Niacinamide Dew Serum",
  deliverables: "1 Reel + 2 Stories",
  postingDeadline: "2027-01-15",
  managerEmail: "manager@glowleaf.example.com",
  ...over,
});

let msgSeq = 0;
const reply = (intent: ReplyIntent, fee: number | null = null, confidence = 0.95, body = "reply text"): EngineEvent => ({
  type: "REPLY",
  messageId: `in-${++msgSeq}`,
  body,
  interpretation: { intent, requested_fee: fee, reason: "test", confidence },
});
const TIMEOUT: EngineEvent = { type: "NO_REPLY_TIMEOUT" };

/** Creates + starts an invitation, then applies events. Returns final record and all emails sent. */
function run(events: EngineEvent[], c = creator(), inv = invitation()) {
  let r = createRecord("CMP-1", c, inv, ctx().now);
  const all = [];
  for (const e of [{ type: "START" } as EngineEvent, ...events]) {
    const res = step(r, e, ctx());
    r = res.record;
    all.push(...res.emails);
  }
  return { r, emails: all, creatorEmails: all.filter((m) => m.audience === "CREATOR"), managerEmails: all.filter((m) => m.audience === "MANAGER") };
}
const kinds = (ms: { kind: string }[]) => ms.map((m) => m.kind);

describe("initial offer (rule 1)", () => {
  it("sends one email at the standard fee with the invite ID in the subject and full brief", () => {
    const { r, creatorEmails } = run([]);
    expect(r.status).toBe("PENDING");
    expect(r.initialOffer).toBe(12000);
    expect(creatorEmails).toHaveLength(1);
    const m = creatorEmails[0];
    expect(m.subject).toBe("[INV-001] Glowleaf Creator Collaboration");
    expect(m.to).toBe("aanya.mehra@example.com");
    for (const s of ["Monsoon Glow 2027", "Niacinamide Dew Serum", "1 Reel + 2 Stories", "2027-01-15", "₹12,000", "confirm"]) {
      expect(m.body).toContain(s);
    }
  });

  it("START is idempotent: a retried start sends nothing", () => {
    const { r } = run([]);
    const again = step(r, { type: "START" }, ctx());
    expect(again.emails).toHaveLength(0);
    expect(again.decision.rule).toBe("IGNORED_ALREADY_STARTED");
  });
});

describe("required negotiation cases", () => {
  it("1. standard fee accepted → CONFIRMED at standard fee", () => {
    const { r, creatorEmails } = run([reply("ACCEPT")]);
    expect(r.status).toBe("CONFIRMED");
    expect(r.negotiatedFee).toBe(12000);
    expect(kinds(creatorEmails)).toEqual(["INITIAL_OFFER", "CONFIRMATION"]);
    expect(creatorEmails[1].subject).toBe("Re: [INV-001] Glowleaf Creator Collaboration");
  });

  it("2. creator requests a fee within maximum → CONFIRMED at requested fee", () => {
    const { r, creatorEmails } = run([reply("COUNTEROFFER", 14000)]);
    expect(r.status).toBe("CONFIRMED");
    expect(r.negotiatedFee).toBe(14000);
    expect(r.decisions.at(-1)!.rule).toBe("R3_ACCEPT_REQUESTED_WITHIN_MAX");
    expect(creatorEmails.at(-1)!.body).toContain("₹14,000");
  });

  it("2b. requesting exactly the maximum is accepted", () => {
    expect(run([reply("COUNTEROFFER", 15000)]).r).toMatchObject({ status: "CONFIRMED", negotiatedFee: 15000 });
  });

  it("3. creator requests a fee above maximum → counter once at maximum", () => {
    const { r, creatorEmails } = run([reply("COUNTEROFFER", 20000)]);
    expect(r.status).toBe("NEGOTIATING");
    expect(r.currentOffer).toBe(15000);
    expect(r.counteredAtMax).toBe(true);
    expect(r.negotiatedFee).toBeNull();
    expect(kinds(creatorEmails)).toEqual(["INITIAL_OFFER", "COUNTER_AT_MAX"]);
    expect(creatorEmails[1].body).toContain("₹15,000");
  });

  it("4. creator accepts the maximum counteroffer → CONFIRMED at maximum", () => {
    const { r, creatorEmails } = run([reply("COUNTEROFFER", 20000), reply("ACCEPT")]);
    expect(r).toMatchObject({ status: "CONFIRMED", negotiatedFee: 15000 });
    expect(kinds(creatorEmails)).toEqual(["INITIAL_OFFER", "COUNTER_AT_MAX", "CONFIRMATION"]);
  });

  it("5. creator rejects the maximum counteroffer → DECLINED politely", () => {
    const { r, creatorEmails } = run([reply("COUNTEROFFER", 20000), reply("REJECT")]);
    expect(r.status).toBe("DECLINED");
    expect(r.decisions.at(-1)!.rule).toBe("R6_DECLINE_ABOVE_MAX");
    expect(kinds(creatorEmails).at(-1)).toBe("DECLINE");
  });

  it("5b. creator insists on above-max fee after counter → DECLINED, never a second counter", () => {
    const { r, creatorEmails } = run([reply("COUNTEROFFER", 20000), reply("COUNTEROFFER", 18000)]);
    expect(r.status).toBe("DECLINED");
    expect(kinds(creatorEmails).filter((k) => k === "COUNTER_AT_MAX")).toHaveLength(1);
  });

  it("5c. after counter at max, a fee BELOW what is on the table is clarified, never auto-confirmed", () => {
    // Asking for less than offered is almost always a misread (e.g. an old/quoted amount), so the
    // safer path is one clarification rather than locking in a deal on that number.
    const { r } = run([reply("COUNTEROFFER", 20000), reply("COUNTEROFFER", 14500)]);
    expect(r).toMatchObject({ status: "NEGOTIATING", negotiatedFee: null, currentOffer: 15000 });
    expect(r.decisions.at(-1)!.rule).toBe("R8_ASK_CLARIFICATION");
  });

  it("5d. after counter at max, asking for exactly the max offer confirms it", () => {
    expect(run([reply("COUNTEROFFER", 20000), reply("COUNTEROFFER", 15000)]).r).toMatchObject({ status: "CONFIRMED", negotiatedFee: 15000 });
  });

  it("6. unclear reply → one clarification; still unclear → DECLINED", () => {
    const first = run([reply("UNCLEAR")]);
    expect(first.r.status).toBe("NEGOTIATING");
    expect(kinds(first.creatorEmails)).toEqual(["INITIAL_OFFER", "CLARIFICATION"]);

    const second = run([reply("UNCLEAR"), reply("UNCLEAR")]);
    expect(second.r.status).toBe("DECLINED");
    expect(second.r.decisions.at(-1)!.rule).toBe("R9_DECLINE_STILL_UNCLEAR");
    expect(kinds(second.creatorEmails)).toEqual(["INITIAL_OFFER", "CLARIFICATION"]); // no further email
  });

  it("6b. unclear then clear acceptance → CONFIRMED", () => {
    expect(run([reply("UNCLEAR"), reply("ACCEPT")]).r.status).toBe("CONFIRMED");
  });

  it("7. unresponsive creator → reminder, then NO_RESPONSE", () => {
    const { r, creatorEmails } = run([TIMEOUT, TIMEOUT]);
    expect(r.status).toBe("NO_RESPONSE");
    expect(kinds(creatorEmails)).toEqual(["INITIAL_OFFER", "REMINDER"]);
  });

  it("8. reminder is sent only once, even across many timeouts and after later replies", () => {
    const a = run([TIMEOUT, TIMEOUT, TIMEOUT, TIMEOUT]);
    expect(kinds(a.creatorEmails).filter((k) => k === "REMINDER")).toHaveLength(1);

    // reply after reminder, then silence again → no second reminder, goes straight to NO_RESPONSE
    const b = run([TIMEOUT, reply("UNCLEAR"), TIMEOUT]);
    expect(kinds(b.creatorEmails).filter((k) => k === "REMINDER")).toHaveLength(1);
    expect(b.r.status).toBe("NO_RESPONSE");
  });

  it("9. creator opts out → DECLINED, no acknowledgement, no further emails ever", () => {
    const { r, creatorEmails } = run([reply("OPT_OUT"), TIMEOUT, reply("ACCEPT")]);
    expect(r.status).toBe("DECLINED");
    expect(r.optedOut).toBe(true);
    expect(kinds(creatorEmails)).toEqual(["INITIAL_OFFER"]);
  });

  it("9b. opt-out is honoured even at low AI confidence", () => {
    expect(run([reply("OPT_OUT", null, 0.3)]).r.optedOut).toBe(true);
  });

  it("10. exclusivity request → ESCALATED with manager email; terms neither agreed nor rejected", () => {
    const { r, creatorEmails, managerEmails } = run([reply("REQUEST_EXCLUSIVITY", null, 0.9, "Happy to, but only if this is exclusive for 3 months.")]);
    expect(r.status).toBe("ESCALATED");
    expect(r.escalationReason).toMatch(/exclusivity/i);
    expect(r.negotiatedFee).toBeNull();
    expect(kinds(creatorEmails)).toEqual(["INITIAL_OFFER", "ESCALATION_HOLD"]);
    expect(creatorEmails[1].body).not.toMatch(/confirm|agree|declin|unfortunately/i);
    expect(managerEmails).toHaveLength(1);
    const m = managerEmails[0];
    expect(m.subject).toBe("ESCALATION [INV-001]");
    expect(m.to).toBe("manager@glowleaf.example.com");
    for (const s of ["Aanya Mehra", "Monsoon Glow 2027", "INV-001", "exclusive for 3 months", "Reason for escalation", "Decision required", "Conversation history"]) {
      expect(m.body).toContain(s);
    }
  });

  it("11. paid-ad usage rights request → ESCALATED", () => {
    const { r, managerEmails } = run([reply("REQUEST_AD_USAGE_RIGHTS")]);
    expect(r.status).toBe("ESCALATED");
    expect(r.escalationReason).toMatch(/usage rights/i);
    expect(managerEmails[0].subject).toBe("ESCALATION [INV-001]");
  });

  it("18. multiple invitations are tracked independently", () => {
    const a = run([reply("ACCEPT")], creator(), invitation({ inviteId: "INV-001" }));
    const b = run([reply("COUNTEROFFER", 30000)], creator({ creatorId: "CR-002", email: "rohan@example.com", standardFee: 10000, maxFee: 13000 }), invitation({ inviteId: "INV-002", creatorId: "CR-002" }));
    const c = run([TIMEOUT, TIMEOUT], creator({ creatorId: "CR-003", email: "kavya@example.com" }), invitation({ inviteId: "INV-003", creatorId: "CR-003" }));
    expect([a.r.status, b.r.status, c.r.status]).toEqual(["CONFIRMED", "NEGOTIATING", "NO_RESPONSE"]);
    expect(b.r.currentOffer).toBe(13000);
    expect(b.creatorEmails.every((m) => m.to === "rohan@example.com" && m.subject.includes("[INV-002]"))).toBe(true);
    expect(a.r.messages.every((m) => m.id.startsWith("INV-001") || m.id.startsWith("in-"))).toBe(true);
  });

  it.each([
    ["CONFIRMED", [reply("ACCEPT")]],
    ["DECLINED", [reply("REJECT")]],
    ["NO_RESPONSE", [TIMEOUT, TIMEOUT]],
    ["ESCALATED", [reply("REQUEST_EXCLUSIVITY")]],
  ] as const)("19. no creator email after terminal status %s", (status, events) => {
    const { r } = run([...events]);
    expect(r.status).toBe(status);
    const before = r.emailsSent;
    let cur = r;
    for (const e of [reply("ACCEPT"), reply("COUNTEROFFER", 13000), reply("UNCLEAR"), TIMEOUT, TIMEOUT, { type: "START" } as EngineEvent]) {
      const res = step(cur, e, ctx());
      expect(res.emails).toHaveLength(0);
      expect(res.record.status).toBe(status);
      cur = res.record;
    }
    expect(cur.emailsSent).toBe(before);
  });
});

describe("AI output is validated and cannot override rules", () => {
  it("malformed AI output is treated as UNCLEAR", () => {
    for (const bad of [null, "ACCEPT", { intent: "YES" }, { intent: "ACCEPT", requested_fee: "15000", reason: "x", confidence: 0.9 }, { intent: "ACCEPT", requested_fee: null, reason: "x", confidence: 7 }]) {
      expect(normaliseInterpretation(bad).intent).toBe("UNCLEAR");
    }
    const res = run([{ type: "REPLY", messageId: "x1", body: "??", interpretation: { garbage: true } }]);
    expect(res.r.decisions.at(-1)!.rule).toBe("R8_ASK_CLARIFICATION");
  });

  it("low-confidence ACCEPT does not confirm a deal", () => {
    const { r } = run([reply("ACCEPT", null, 0.5)]);
    expect(r.status).toBe("NEGOTIATING");
    expect(r.negotiatedFee).toBeNull();
  });

  it("'ACCEPT' with a fee above maximum is handled as a counter, never confirmed above max", () => {
    const { r } = run([reply("ACCEPT", 25000)]);
    expect(r.status).toBe("NEGOTIATING");
    expect(r.currentOffer).toBe(15000);
  });

  it("REJECT that names a higher fee before any counter gets the one counter at max", () => {
    expect(run([reply("REJECT", 18000)]).r.counteredAtMax).toBe(true);
  });

  it("COUNTEROFFER without a fee asks for clarification", () => {
    expect(run([reply("COUNTEROFFER", null)]).r.decisions.at(-1)!.rule).toBe("R8_ASK_CLARIFICATION");
  });

  it("duplicate delivery of the same reply is ignored (idempotent)", () => {
    const { r } = run([reply("UNCLEAR")]);
    const dup: EngineEvent = { type: "REPLY", messageId: r.messages.at(-2)!.id, body: "dup", interpretation: { intent: "UNCLEAR", requested_fee: null, reason: "", confidence: 1 } };
    const res = step(r, dup, ctx());
    expect(res.decision.rule).toBe("IGNORED_DUPLICATE");
    expect(res.emails).toHaveLength(0);
  });

  it("does not mutate the input record", () => {
    const { r } = run([]);
    const snapshot = JSON.stringify(r);
    step(r, reply("ACCEPT"), ctx());
    expect(JSON.stringify(r)).toBe(snapshot);
  });

  it("every outbound email has a unique idempotency key", () => {
    const { emails } = run([reply("UNCLEAR"), reply("COUNTEROFFER", 20000), TIMEOUT, reply("REQUEST_EXCLUSIVITY")]);
    const keys = emails.map((e) => e.idempotencyKey);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("follow-up timing helper", () => {
  it("is due only after the wait period and only while awaiting a reply", () => {
    const { r } = run([]);
    const sent = Date.parse(r.messages[0].sentAt);
    const day = 86_400_000;
    expect(isFollowUpDue(r, new Date(sent + day).toISOString(), 3 * day)).toBe(false);
    expect(isFollowUpDue(r, new Date(sent + 3 * day).toISOString(), 3 * day)).toBe(true);
    const replied = step(r, reply("UNCLEAR"), ctx()).record; // we sent clarification → awaiting again
    expect(isFollowUpDue(replied, new Date(sent + 10 * day).toISOString(), 3 * day)).toBe(true);
    const done = step(r, reply("ACCEPT"), ctx()).record;
    expect(isFollowUpDue(done, new Date(sent + 10 * day).toISOString(), 3 * day)).toBe(false);
  });
});

describe("invariants under random conversations", () => {
  // Small deterministic PRNG so failures are reproducible.
  function prng(seed: number) {
    return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  }

  it("never exceeds max fee, never over-emails, never negotiates endlessly", () => {
    const rand = prng(42);
    for (let trial = 0; trial < 3000; trial++) {
      const std = 5000 + Math.floor(rand() * 10) * 1000;
      const c = creator({ standardFee: std, maxFee: std + Math.floor(rand() * 5) * 1000 });
      let r: InvitationRecord = step(createRecord("CMP", c, invitation(), ctx().now), { type: "START" }, ctx()).record;
      let terminalAt: number | null = null;
      for (let n = 0; n < 12; n++) {
        const roll = rand();
        const ev: EngineEvent =
          roll < 0.15
            ? TIMEOUT
            : roll < 0.2
              ? { type: "REPLY", messageId: `m${trial}-${n}`, body: "", interpretation: { nonsense: rand() } }
              : reply(REPLY_INTENTS[Math.floor(rand() * REPLY_INTENTS.length)], rand() < 0.6 ? Math.floor(rand() * 30000) : null, rand());
        const res = step(r, ev, ctx());
        if (terminalAt !== null) expect(res.emails.filter((m) => m.audience === "CREATOR")).toHaveLength(0);
        r = res.record;
        if (terminalAt === null && ["CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"].includes(r.status)) terminalAt = n;
      }
      const out = r.messages.filter((m) => m.direction === "OUTBOUND" && m.audience === "CREATOR");
      expect(r.emailsSent).toBe(out.length);
      expect(r.emailsSent).toBeLessThanOrEqual(MAX_CREATOR_EMAILS);
      expect(out.filter((m) => m.kind === "REMINDER").length).toBeLessThanOrEqual(1);
      expect(out.filter((m) => m.kind === "COUNTER_AT_MAX").length).toBeLessThanOrEqual(1);
      expect(out.filter((m) => m.kind === "CLARIFICATION").length).toBeLessThanOrEqual(1);
      if (r.negotiatedFee !== null) {
        expect(r.status).toBe("CONFIRMED");
        expect(r.negotiatedFee).toBeLessThanOrEqual(c.maxFee);
      }
      if (r.status === "CONFIRMED") expect(r.negotiatedFee).not.toBeNull();
      if (r.optedOut) {
        const optIdx = r.messages.findIndex((m) => m.interpretation?.intent === "OPT_OUT");
        expect(r.messages.slice(optIdx + 1).filter((m) => m.direction === "OUTBOUND" && m.audience === "CREATOR")).toHaveLength(0);
      }
      expect(r.currentOffer).toBeLessThanOrEqual(c.maxFee);
    }
  });
});
