/** "Check sample data": the sandbox run must always finish the whole workflow on the 12-creator sample. */
import { describe, expect, it } from "vitest";
import { buildWorkbookBytes, mesaSampleSheets } from "@/lib/domain/sample-workbook";
import { validateWorkbookBuffer } from "@/lib/domain/workbook";
import { runSampleCampaign } from "@/lib/server/sample-run";

describe("sample data sandbox run", () => {
  it("validates the Mesa-format sample workbook", () => {
    const v = validateWorkbookBuffer(buildWorkbookBytes(mesaSampleSheets()), { today: "2026-12-01" });
    expect(v).toMatchObject({ valid: true, errors: [] });
    expect(v.creators).toHaveLength(12);
  });

  it("resolves all 12 invitations, inside every creator's maximum, with one summary in the required format", async () => {
    const run = await runSampleCampaign();
    expect(run.validation).toMatchObject({ valid: true, creators: 12, invitations: 12, errors: 0 });
    expect(run.report.complete).toBe(true);
    expect(run.report.remaining).toEqual([]);
    expect(run.report.emails).toHaveLength(1);
    expect(run.report.subject).toBe("Creator outreach summary");
    for (const l of run.report.lines) expect(l).toMatch(/^INV-\d{3} \| (CONFIRMED|DECLINED|NO_RESPONSE|ESCALATED) \| (\d+|-)$/);
    for (const r of run.records) {
      if (r.negotiatedFee !== null) expect(r.negotiatedFee).toBeLessThanOrEqual(r.creator.maxFee);
      expect(r.messages.filter((m) => m.direction === "OUTBOUND" && m.audience === "CREATOR").length).toBeLessThanOrEqual(5);
    }
    const statuses = new Set(run.records.map((r) => r.status));
    expect(statuses).toEqual(new Set(["CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"]));
    expect(run.delivery.failed).toBe(0);
  });

  it("returns the same run every time (deterministic, computed once)", async () => {
    expect(await runSampleCampaign()).toBe(await runSampleCampaign());
  });
});

describe("sample campaign loaded into the agent", () => {
  it("adds the finished campaign once, every email already sent, and nothing is delivered", async () => {
    const { MemoryRepository } = await import("@/lib/server/store/memory-store");
    const { CampaignService } = await import("@/lib/server/service");
    const { SimulatedInterpreter } = await import("@/lib/server/adapters");
    const { SAMPLE_CAMPAIGN_ID } = await import("@/lib/server/sample-run");
    const sent: unknown[] = [];
    const mailer = { send: async (e: unknown) => (sent.push(e), { id: "x" }) };
    const repo = new MemoryRepository();
    const svc = new CampaignService(repo, mailer as never, new SimulatedInterpreter(), { brandEmail: "b@example.com", followUpWaitMs: 1, allowInjectedInterpretation: false, now: () => "2026-12-11T10:00:00.000Z" });

    expect(await svc.loadSampleCampaign()).toEqual({ created: true, campaignId: SAMPLE_CAMPAIGN_ID });
    expect(await svc.loadSampleCampaign()).toEqual({ created: false, campaignId: SAMPLE_CAMPAIGN_ID });
    const view = (await svc.getCampaignView())!;
    expect(view.campaign).toMatchObject({ id: SAMPLE_CAMPAIGN_ID, status: "COMPLETED" });
    expect(view.campaign.contentHash).toBeUndefined();
    expect(view.records).toHaveLength(12);
    expect(view.records.every((r) => r.campaignId === SAMPLE_CAMPAIGN_ID)).toBe(true);
    expect(view.records.map((r) => r.updatedAt).sort().at(-1)! <= "2026-12-11T10:00:00.000Z").toBe(true);
    const outbox = await svc.listOutbox(SAMPLE_CAMPAIGN_ID);
    expect(outbox.length).toBeGreaterThan(0);
    expect(outbox.every((o) => o.status === "SENT")).toBe(true);

    await svc.dispatchOutbox();
    expect((await svc.runDueFollowUps()).processed).toEqual([]);
    expect(sent).toHaveLength(0);
    expect((await svc.getReport())!.complete).toBe(true);
  });
});
