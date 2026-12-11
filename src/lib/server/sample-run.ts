/**
 * Sample data: runs the 12-creator sample campaign end to end in a private sandbox
 * (in-memory storage, simulated email, scripted creator replies). It never sends email.
 *
 * - runSampleCampaign(): the result, for the "Check sample data" page.
 * - seedSampleCampaign(repo): copies that finished campaign into the real store, every email
 *   already marked as sent, so the agent's Overview and Tracker show the sample straight away.
 */
import { budgetSummary, campaignAnalytics, deliveryStats, type BudgetSummary, type CampaignAnalytics, type DeliveryStats } from "@/lib/domain/dashboard";
import { buildWorkbookBytes, mesaSampleSheets } from "@/lib/domain/sample-workbook";
import type { InvitationRecord } from "@/lib/domain/types";
import { validateWorkbookBuffer } from "@/lib/domain/workbook";
import { SimulatedInterpreter, SimulatedMailer } from "./adapters";
import { CampaignService, type CampaignReport } from "./service";
import { MemoryRepository } from "./store/memory-store";
import type { OutboxEntry, Repository, StoredCampaign } from "./store/types";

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
export const SAMPLE_CAMPAIGN_ID = "CMP-SAMPLE01";
export const SAMPLE_START_KEY = "glowleaf-sample-data-v1";
export const SAMPLE_CAMPAIGN_NAME = "Glow Serum Launch (sample data)";

/** Runs the sample campaign to completion in a fresh in-memory sandbox. */
async function sandbox() {
  const bytes = buildWorkbookBytes(mesaSampleSheets());
  const validation = validateWorkbookBuffer(bytes, { today: START.slice(0, 10) });
  let t = Date.parse(START);
  const repo = new MemoryRepository();
  const svc = new CampaignService(repo, new SimulatedMailer(), new SimulatedInterpreter(), {
    brandEmail: "partnerships@glowleaf.example.com",
    followUpWaitMs: 1,
    allowInjectedInterpretation: true,
    now: () => new Date((t += 7 * 60_000)).toISOString(), // seven minutes per step
  });
  const started = await svc.startCampaign(bytes, "sample-data");
  if (!started.ok) throw new Error("The sample workbook did not validate.");
  const id = started.campaign.id;
  const { steps } = await svc.runDemo(id);
  return { repo, svc, id, steps, validation, endedAt: new Date(t).toISOString() };
}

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
  const { svc, id, steps, validation: v, endedAt } = await sandbox();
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
    analytics: campaignAnalytics(view.records, view.campaign, endedAt),
    budget: budgetSummary(view.records),
    delivery: deliveryStats(
      outbox.map((o) => ({ key: o.key, inviteId: o.inviteId, kind: o.email.kind, to: o.email.to, status: o.status, failureKind: o.failureKind, lastError: o.lastError })),
    ),
    steps,
  };
}

const ISO = /"(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)"/g;

/**
 * Builds the finished sample campaign for the real store: its own id, timestamps moved so it
 * finished at `now`, and every email already SENT (so nothing is ever delivered or retried).
 */
export async function sampleCampaignSnapshot(now: string): Promise<{ campaign: StoredCampaign; records: InvitationRecord[]; outbox: OutboxEntry[] }> {
  const { repo, id, endedAt } = await sandbox();
  const shift = Date.parse(now) - Date.parse(endedAt);
  const raw = JSON.stringify({
    campaign: await repo.getCampaign(id),
    records: await repo.listRecords(id),
    outbox: await repo.listOutbox({ campaignId: id }),
  })
    .split(id)
    .join(SAMPLE_CAMPAIGN_ID)
    .replace(ISO, (_, d: string) => JSON.stringify(new Date(Date.parse(d) + shift).toISOString()));
  const snap = JSON.parse(raw) as { campaign: StoredCampaign; records: InvitationRecord[]; outbox: OutboxEntry[] };
  const { contentHash: _ignored, ...campaign } = snap.campaign;
  void _ignored; // no fingerprint: uploading the same sample sheet yourself is not flagged as "already started"
  return {
    campaign: { ...campaign, id: SAMPLE_CAMPAIGN_ID, name: SAMPLE_CAMPAIGN_NAME, startKey: SAMPLE_START_KEY, reviewQueue: [] },
    records: snap.records,
    outbox: snap.outbox.map((o) => ({ ...o, status: "SENT" as const, claimedUntil: null, lastError: null, failureKind: null, providerId: o.providerId ?? "sample-sandbox" })),
  };
}

/** Adds the finished sample campaign to the store once (no email is sent). Safe to call repeatedly. */
export async function seedSampleCampaign(repo: Repository, now = new Date().toISOString()): Promise<{ created: boolean; campaignId: string }> {
  if (await repo.findCampaignByStartKey(SAMPLE_START_KEY)) return { created: false, campaignId: SAMPLE_CAMPAIGN_ID };
  const { campaign, records, outbox } = await sampleCampaignSnapshot(now);
  try {
    await repo.createCampaign(campaign, records, outbox);
  } catch (e) {
    if (await repo.findCampaignByStartKey(SAMPLE_START_KEY)) return { created: false, campaignId: SAMPLE_CAMPAIGN_ID }; // raced
    throw e;
  }
  return { created: true, campaignId: SAMPLE_CAMPAIGN_ID };
}
