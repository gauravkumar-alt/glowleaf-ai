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
