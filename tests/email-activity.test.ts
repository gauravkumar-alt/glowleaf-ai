/** Email activity feed: every sent email and received reply, with who it went to, newest first. */
import { describe, expect, it } from "vitest";
import { buildWorkbookBytes, mesaSampleSheets } from "@/lib/domain/sample-workbook";
import { headline } from "@/lib/email-activity";
import { SimulatedInterpreter, SimulatedMailer } from "@/lib/server/adapters";
import { CampaignService } from "@/lib/server/service";
import { MemoryRepository } from "@/lib/server/store/memory-store";

describe("email activity", () => {
  it("lists offers, replies and answers with recipients, newest first", async () => {
    let t = Date.parse("2026-12-15T06:00:00Z");
    const svc = new CampaignService(new MemoryRepository(), new SimulatedMailer(), new SimulatedInterpreter(), {
      brandEmail: "b@example.com",
      followUpWaitMs: 600_000,
      allowInjectedInterpretation: false,
      now: () => new Date((t += 1000)).toISOString(),
    });
    const s = await svc.startCampaign(buildWorkbookBytes(mesaSampleSheets()), "x");
    if (!s.ok) throw new Error("not started");
    await svc.simulate(s.campaign.id, "INV-001", "ACCEPT");

    const { emails: feed, totals } = await svc.emailActivity();
    expect(totals).toEqual({ sent: feed.filter((e) => e.status === "SENT").length, received: 1, failed: 0 });
    const offers = feed.filter((e) => e.kind === "INITIAL_OFFER");
    expect(offers).toHaveLength(12);
    expect(offers.every((e) => e.status === "SENT" && e.to.endsWith("@example.com"))).toBe(true);

    const reply = feed.find((e) => e.direction === "INBOUND")!;
    expect(reply).toMatchObject({ inviteId: "INV-001", status: "RECEIVED", toName: "Riya Kapoor", campaignId: s.campaign.id });
    expect(headline(reply)).toBe("Reply received from Riya Kapoor");

    const confirm = feed.find((e) => e.kind === "CONFIRMATION")!;
    expect(headline(confirm)).toBe("Confirmation sent to Riya Kapoor");
    expect(feed[0].at >= feed[feed.length - 1].at).toBe(true);
  });
});
