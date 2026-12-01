/** Phase G–H: outcome analytics (separate from, and never altering, the required summary). */
import { describe, expect, it } from "vitest";
import { campaignAnalytics, formatDuration, outcomeReason } from "@/lib/domain/dashboard";
import { summaryBody } from "@/lib/domain/report";
import { buildWorkbookBytes, sampleSheets } from "@/lib/domain/sample-workbook";
import { SimulatedInterpreter, SimulatedMailer } from "@/lib/server/adapters";
import { CampaignService } from "@/lib/server/service";
import { MemoryRepository } from "@/lib/server/store/memory-store";

async function demoCampaign() {
  let t = Date.parse("2027-01-01T09:00:00Z");
  const svc = new CampaignService(new MemoryRepository(), new SimulatedMailer(), new SimulatedInterpreter(), {
    brandEmail: "b@glowleaf.example.com",
    followUpWaitMs: 1,
    allowInjectedInterpretation: true,
    now: () => new Date((t += 60_000)).toISOString(), // one minute per step
  });
  const s = await svc.startCampaign(buildWorkbookBytes(sampleSheets()), "k");
  if (!s.ok) throw new Error();
  await svc.runDemo(s.campaign.id);
  return (await svc.getCampaignView(s.campaign.id))!;
}

describe("campaign analytics", () => {
  it("summarises the scripted demo campaign correctly", async () => {
    const view = await demoCampaign();
    const a = campaignAnalytics(view.records, view.campaign, "2027-02-01T00:00:00Z");
    // Demo confirms INV-001 12000, INV-002 11500, INV-003 18000, INV-007 11000, INV-011 11000
    expect(a).toMatchObject({
      total: 12,
      resolved: 12,
      confirmed: 5,
      confirmationRate: 42,
      committed: 63500,
      averageConfirmedFee: 12700,
      premiumOverStandard: 6000, // 0 + 1500 + 3000 + 0 + 1500
      keptUnderMax: 8500, // 3000 + 1500 + 0 + 3000 + 1000
      finished: true,
    });
    expect(a.unsuccessful).toEqual([
      { reason: "Asked for exclusivity (escalated)", count: 1 },
      { reason: "Asked for paid-ad usage rights (escalated)", count: 1 },
      { reason: "Creator declined", count: 1 },
      { reason: "No response after reminder", count: 1 },
      { reason: "Opted out of emails", count: 1 },
      { reason: "Reply stayed unclear after clarification", count: 1 },
      { reason: "Wanted more than the approved maximum", count: 1 },
    ]);
    expect(a.durationMs).toBeGreaterThan(0);
  });

  it("never changes the required summary format", async () => {
    const view = await demoCampaign();
    campaignAnalytics(view.records, view.campaign, "2027-02-01T00:00:00Z");
    for (const line of summaryBody(view.records).split("\n")) {
      expect(line).toMatch(/^INV-\d{3} \| (CONFIRMED|DECLINED|NO_RESPONSE|ESCALATED) \| (\d+|-)$/);
    }
  });

  it("handles an empty or just-started campaign without dividing by zero", () => {
    const a = campaignAnalytics([], { createdAt: "2027-01-01T00:00:00Z", completedAt: null }, "2027-01-01T05:00:00Z");
    expect(a).toMatchObject({ total: 0, confirmationRate: 0, averageConfirmedFee: null, finished: false, unsuccessful: [] });
    expect(a.durationMs).toBe(5 * 3_600_000);
  });

  it("outcomeReason is null for open or confirmed invitations", async () => {
    const view = await demoCampaign();
    expect(outcomeReason(view.records.find((r) => r.inviteId === "INV-001")!)).toBeNull();
    expect(outcomeReason(view.records.find((r) => r.inviteId === "INV-009")!)).toBe("Opted out of emails");
  });

  it.each([
    [5 * 60_000, "5 min"],
    [3 * 3_600_000 + 7 * 60_000, "3 h 7 min"],
    [2 * 86_400_000 + 5 * 3_600_000, "2 d 5 h"],
  ])("formatDuration(%i) = %s", (ms, text) => {
    expect(formatDuration(ms)).toBe(text);
  });
});
