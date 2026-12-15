/** Reminders must fire within a short live test, for every running campaign, and only once. */
import { describe, expect, it } from "vitest";
import { buildWorkbookBytes, mesaSampleSheets, sampleSheets } from "@/lib/domain/sample-workbook";
import { SimulatedInterpreter, SimulatedMailer } from "@/lib/server/adapters";
import { followUpWait } from "@/lib/server/container";
import { CampaignService } from "@/lib/server/service";
import { MemoryRepository } from "@/lib/server/store/memory-store";

describe("follow-up wait", () => {
  it("defaults to 10 minutes", () => expect(followUpWait({})).toBe(10 * 60_000));
  it("FOLLOW_UP_MINUTES wins over FOLLOW_UP_HOURS", () => expect(followUpWait({ FOLLOW_UP_MINUTES: "3", FOLLOW_UP_HOURS: "72" })).toBe(3 * 60_000));
  it("FOLLOW_UP_HOURS still works", () => expect(followUpWait({ FOLLOW_UP_HOURS: "72" })).toBe(72 * 3_600_000));
  it("ignores bad values", () => expect(followUpWait({ FOLLOW_UP_MINUTES: "abc", FOLLOW_UP_HOURS: "-1" })).toBe(10 * 60_000));
});

describe("tick", () => {
  it("sends due reminders for every running campaign, not just the newest, and never twice", async () => {
    let t = Date.parse("2026-12-14T04:00:00Z");
    const mailer = new SimulatedMailer();
    const svc = new CampaignService(new MemoryRepository(), mailer, new SimulatedInterpreter(), {
      brandEmail: "b@example.com",
      followUpWaitMs: 10 * 60_000,
      allowInjectedInterpretation: false,
      now: () => new Date(t).toISOString(),
    });
    const a = await svc.startCampaign(buildWorkbookBytes(sampleSheets()), "a");
    const b = await svc.startCampaign(buildWorkbookBytes(mesaSampleSheets()), "b");
    if (!a.ok || !b.ok) throw new Error("did not start");

    t += 5 * 60_000; // not due yet
    expect((await svc.tick()).followUps.processed).toEqual([]);

    t += 6 * 60_000; // 11 minutes: one reminder each, in both campaigns
    const first = await svc.tick();
    const total = a.campaign.inviteIds.length + b.campaign.inviteIds.length;
    expect(first.followUps.processed).toHaveLength(total);
    expect((await svc.tick()).followUps.processed).toEqual([]); // calling again does nothing

    t += 11 * 60_000; // second wait: NO_RESPONSE, campaign finishes
    await svc.tick();
    for (const c of [a.campaign, b.campaign]) {
      const view = (await svc.getCampaignView(c.id))!;
      expect(view.records.every((r) => r.status === "NO_RESPONSE" && r.remindersSent === 1)).toBe(true);
      expect((await svc.getReport(c.id))!.complete).toBe(true);
    }
  });
});

describe("summary safety net", () => {
  it("a tick queues the missing summary for a finished campaign that never got one, exactly once", async () => {
    let t = Date.parse("2026-12-15T06:00:00Z");
    const repo = new MemoryRepository();
    const mailer = new SimulatedMailer();
    const svc = new CampaignService(repo, mailer, new SimulatedInterpreter(), {
      brandEmail: "b@example.com",
      followUpWaitMs: 600_000,
      allowInjectedInterpretation: false,
      now: () => new Date((t += 1000)).toISOString(),
    });
    const s = await svc.startCampaign(buildWorkbookBytes(mesaSampleSheets()), "x");
    if (!s.ok) throw new Error("not started");
    // Simulate a crash after the last invitation became final but before the summary was queued.
    for (const r of await repo.listRecords(s.campaign.id)) {
      await repo.saveRecord({ ...r, status: "NO_RESPONSE" }, r.version, []);
    }
    expect((await svc.getReport(s.campaign.id))!.emails).toHaveLength(0);

    await svc.tick();
    await svc.tick();
    const report = (await svc.getReport(s.campaign.id))!;
    expect(report.emails).toHaveLength(1);
    expect(report.emails[0].status).toBe("SENT");
    expect((await repo.getCampaign(s.campaign.id))!.status).toBe("COMPLETED");
  });
});
