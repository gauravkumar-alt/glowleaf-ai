/**
 * "Check sample data": runs the 12-creator sample campaign end to end in a private sandbox
 * (in-memory storage, simulated email, keyword reply reader). It never sends email and never
 * touches the real campaign, so it works the same in live mode and for any tester.
 */
import { budgetSummary, campaignAnalytics, deliveryStats, type BudgetSummary, type CampaignAnalytics, type DeliveryStats } from "@/lib/domain/dashboard";
import { buildWorkbookBytes, mesaSampleSheets } from "@/lib/domain/sample-workbook";
import type { InvitationRecord } from "@/lib/domain/types";
import { validateWorkbookBuffer } from "@/lib/domain/workbook";
import { SimulatedInterpreter, SimulatedMailer } from "./adapters";
import { CampaignService, type CampaignReport } from "./service";
import { MemoryRepository } from "./store/memory-store";

export interface SampleRun {
  campaignName: string;
  startedAt: string;
  validation: { valid: boolean; creators: number; invitations: number; errors: number; warnings: number; budgetAtStandard: number; budgetCeiling: number };
  records: InvitationRecord[];
  report: CampaignReport;
  analytics: CampaignAnalytics;
  budget: BudgetSummary;
  delivery: DeliveryStats;
  steps: number;
}

const START = "2026-12-01T09:00:00Z";
let cached: Promise<SampleRun> | null = null;

/** Deterministic (fixed clock, scripted replies), so the result is computed once per server instance. */
export function runSampleCampaign(): Promise<SampleRun> {
  cached ??= build().catch((e) => {
    cached = null;
    throw e;
  });
  return cached;
}

async function build(): Promise<SampleRun> {
  const bytes = buildWorkbookBytes(mesaSampleSheets());
  const v = validateWorkbookBuffer(bytes, { today: START.slice(0, 10) });

  let t = Date.parse(START);
  const svc = new CampaignService(new MemoryRepository(), new SimulatedMailer(), new SimulatedInterpreter(), {
    brandEmail: "partnerships@glowleaf.example.com",
    followUpWaitMs: 1,
    allowInjectedInterpretation: true,
    now: () => new Date((t += 7 * 60_000)).toISOString(), // seven minutes per step
  });
  const started = await svc.startCampaign(bytes, "sample-data");
  if (!started.ok) throw new Error("The sample workbook did not validate.");
  const id = started.campaign.id;
  const { steps } = await svc.runDemo(id);

  const view = (await svc.getCampaignView(id))!;
  const outbox = await svc.listOutbox(id);
  const report = (await svc.getReport(id))!;
  return {
    campaignName: view.campaign.name,
    startedAt: view.campaign.createdAt,
    validation: {
      valid: v.valid,
      creators: v.creators.length,
      invitations: v.invitations.length,
      errors: v.errors.length,
      warnings: v.warnings.length,
      budgetAtStandard: v.creators.reduce((n, c) => n + c.standardFee, 0),
      budgetCeiling: v.creators.reduce((n, c) => n + c.maxFee, 0),
    },
    records: view.records,
    report,
    analytics: campaignAnalytics(view.records, view.campaign, new Date(t).toISOString()),
    budget: budgetSummary(view.records),
    delivery: deliveryStats(
      outbox.map((o) => ({ key: o.key, inviteId: o.inviteId, kind: o.email.kind, to: o.email.to, status: o.status, failureKind: o.failureKind, lastError: o.lastError })),
    ),
    steps,
  };
}
