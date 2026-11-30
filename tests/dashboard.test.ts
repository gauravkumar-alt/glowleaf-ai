import { describe, expect, it } from "vitest";
import { budgetSummary, filterAndSort, highestAsk, recentActivity } from "@/lib/domain/dashboard";
import { createRecord, step, type EngineEvent } from "@/lib/domain/engine";
import type { Creator, Invitation, InvitationRecord, ReplyIntent } from "@/lib/domain/types";
import { relativeTime } from "@/lib/format";
import { computeStats } from "@/lib/server/service";

let minute = 0;
const ctx = () => ({ now: new Date(Date.parse("2027-01-01T09:00:00Z") + ++minute * 60_000).toISOString(), brandEmail: "b@glowleaf.example.com" });

function make(id: number, std: number, max: number, events: [ReplyIntent | "TIMEOUT", number?][] = []): InvitationRecord {
  const c: Creator = { creatorId: `CR-${id}`, name: `Creator ${id}`, email: `c${id}@example.com`, niche: id % 2 ? "Skincare" : "Fitness", standardFee: std, maxFee: max };
  const inv: Invitation = { inviteId: `INV-${String(id).padStart(3, "0")}`, creatorId: c.creatorId, campaign: "Glow", product: "Serum", deliverables: "1 Reel", postingDeadline: "2027-01-15", managerEmail: "m@glowleaf.example.com" };
  let r = step(createRecord("C", c, inv, ctx().now), { type: "START" }, ctx()).record;
  events.forEach(([intent, fee], i) => {
    const ev: EngineEvent =
      intent === "TIMEOUT"
        ? { type: "NO_REPLY_TIMEOUT" }
        : { type: "REPLY", messageId: `${id}-${i}`, body: "x", interpretation: { intent, requested_fee: fee ?? null, reason: "", confidence: 0.95 } };
    r = step(r, ev, ctx()).record;
  });
  return r;
}

const records = () => [
  make(1, 12000, 15000, [["ACCEPT"]]),
  make(2, 10000, 13000, [["COUNTEROFFER", 20000]]),
  make(3, 15000, 18000, [["COUNTEROFFER", 16000]]),
  make(4, 9000, 11000, [["REQUEST_EXCLUSIVITY"]]),
  make(10, 8000, 10000),
];

describe("dashboard helpers", () => {
  it("computeStats counts every status and completion", () => {
    const s = computeStats(records());
    expect(s).toMatchObject({ total: 5, confirmed: 2, negotiating: 1, escalated: 1, pending: 1, resolved: 3, completionPct: 60, committedSpend: 28000 });
  });

  it("budgetSummary totals standard, ceiling, committed and headroom", () => {
    expect(budgetSummary(records())).toEqual({
      standardTotal: 54000,
      ceilingTotal: 67000,
      committed: 28000, // 12000 + 16000
      confirmedAtStandard: 27000,
      savedVsMax: 5000, // (15000-12000) + (18000-16000)
    });
  });

  it("recentActivity is newest first and skips ignored events", () => {
    const a = recentActivity(records(), 3);
    expect(a).toHaveLength(3);
    expect(Date.parse(a[0].at)).toBeGreaterThanOrEqual(Date.parse(a[1].at));
    // INV-010 is built last in records(), so its initial offer is the newest event; INV-004's escalation precedes it.
    expect(a[0]).toMatchObject({ inviteId: "INV-010", rule: "R1_INITIAL_OFFER" });
    expect(a[1]).toMatchObject({ inviteId: "INV-004", rule: "R13_ESCALATE" });
    expect(recentActivity(records(), 99).some((x) => x.rule.startsWith("IGNORED"))).toBe(false);
  });

  it("highestAsk reads the creator's largest requested fee", () => {
    const [, r2, , , r10] = records();
    expect(highestAsk(r2)).toBe(20000);
    expect(highestAsk(r10)).toBeNull();
  });

  it("filterAndSort filters by status and text, sorts numerically, and breaks ties by ID", () => {
    const rs = records();
    expect(filterAndSort(rs, { status: "CONFIRMED" }).map((r) => r.inviteId)).toEqual(["INV-001", "INV-003"]);
    expect(filterAndSort(rs, { query: "fitness" }).map((r) => r.inviteId)).toEqual(["INV-002", "INV-004", "INV-010"]);
    expect(filterAndSort(rs, { query: "INV-01" }).map((r) => r.inviteId)).toEqual(["INV-010"]);
    expect(filterAndSort(rs, { sort: "inviteId" }).map((r) => r.inviteId)).toEqual(["INV-001", "INV-002", "INV-003", "INV-004", "INV-010"]);
    expect(filterAndSort(rs, { sort: "standardFee", dir: "desc" })[0].inviteId).toBe("INV-003");
    expect(filterAndSort(rs, { sort: "negotiatedFee", dir: "desc" }).map((r) => r.negotiatedFee)).toEqual([16000, 12000, null, null, null]);
    expect(filterAndSort(rs, { sort: "status" })[0].status).toBe("ESCALATED");
    expect(filterAndSort(rs, { query: "nobody" })).toEqual([]);
  });

  it("relativeTime formats elapsed time", () => {
    const now = Date.parse("2027-01-02T12:00:00Z");
    expect(relativeTime("2027-01-02T11:59:40Z", now)).toBe("just now");
    expect(relativeTime("2027-01-02T11:15:00Z", now)).toBe("45 min ago");
    expect(relativeTime("2027-01-02T07:00:00Z", now)).toBe("5 h ago");
    expect(relativeTime("2027-01-01T10:00:00Z", now)).toBe("yesterday");
    expect(relativeTime("2026-12-28T12:00:00Z", now)).toBe("5 days ago");
  });
});
