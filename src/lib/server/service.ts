/**
 * Campaign service: the only place that combines validation, the rules engine,
 * storage, the AI interpreter and the mailer. API routes are thin wrappers around it.
 */
import { createHash, randomUUID } from "node:crypto";
import { createRecord, isFollowUpDue, isTerminal, step, type EngineEvent, type EngineResult } from "@/lib/domain/engine";
import { buildSummaryEmails, isCampaignComplete, SUMMARY_SUBJECT, summaryLine } from "@/lib/domain/report";
import { DEMO_SCRIPT, simReplyText, type SimAction } from "@/lib/domain/sim-scenarios";
import type { EmailMessage, InvitationRecord } from "@/lib/domain/types";
import { validateWorkbookBuffer, type WorkbookValidationResult } from "@/lib/domain/workbook";
import { classifyInbound, stripQuotedReply } from "@/lib/domain/inbound";
import { groundInterpretation } from "@/lib/domain/interpretation";
import { simulateInterpretation } from "@/lib/domain/sim-interpreter";
import type { Mailer, ReplyInterpreter } from "./adapters";
import type { InboundEmail } from "@/lib/domain/inbound";
import type { InboxReader } from "./inbox";
import { ConflictError, type OutboxEntry, type Repository, type StoredCampaign } from "./store/types";

export interface ServiceOptions {
  brandEmail: string;
  /** How long to wait for a reply before a reminder / NO_RESPONSE. */
  followUpWaitMs: number;
  /** Allows callers to pass a ready-made interpretation (automated tests in simulation mode only). */
  allowInjectedInterpretation: boolean;
  /** Where creator replies are read from (Resend inbound in live mode). Absent in simulation. */
  inbox?: InboxReader;
  now?: () => string;
}

type InboundOutcome =
  | { kind: "processed"; item: InboxPollResult["processed"][number] }
  | { kind: "duplicate" }
  | { kind: "skipped"; reason: string };

export interface InboxPollResult {
  checked: number;
  processed: { inviteId: string; rule: string; summary: string }[];
  alreadyProcessed: number;
  skipped: { from: string; subject: string; reason: string }[];
}

const SEND_LEASE_MS = 2 * 60_000;
/** Outbox entries for campaign-level emails (the summary) use this in place of an invitation ID. */
const SUMMARY_INVITE_ID = "*";
const MAX_SEND_ATTEMPTS = 3;

export class NotFoundError extends Error {
  constructor(what: string) {
    super(`${what} not found`);
    this.name = "NotFoundError";
  }
}

export interface CampaignView {
  campaign: StoredCampaign;
  records: InvitationRecord[];
  stats: CampaignStats;
}

export interface CampaignReport {
  campaignId: string;
  complete: boolean;
  /** Invitations that are still open (report waits for these). */
  remaining: string[];
  subject: string;
  /** Exactly the lines the summary email contains, in workbook order. */
  lines: string[];
  /** Summary emails queued/sent (one per brand manager). Empty until the campaign completes. */
  emails: { to: string; body: string; status: string; queuedAt: string; sentAt: string | null }[];
}

export interface CampaignStats {
  total: number;
  pending: number;
  negotiating: number;
  confirmed: number;
  declined: number;
  noResponse: number;
  escalated: number;
  resolved: number;
  completionPct: number;
  committedSpend: number;
}

export function computeStats(records: InvitationRecord[]): CampaignStats {
  const count = (s: InvitationRecord["status"]) => records.filter((r) => r.status === s).length;
  const resolved = records.filter((r) => isTerminal(r.status)).length;
  return {
    total: records.length,
    pending: count("PENDING"),
    negotiating: count("NEGOTIATING"),
    confirmed: count("CONFIRMED"),
    declined: count("DECLINED"),
    noResponse: count("NO_RESPONSE"),
    escalated: count("ESCALATED"),
    resolved,
    completionPct: records.length ? Math.round((resolved / records.length) * 100) : 0,
    committedSpend: records.reduce((s, r) => s + (r.status === "CONFIRMED" ? (r.negotiatedFee ?? 0) : 0), 0),
  };
}

export class CampaignService {
  private readonly now: () => string;
  private dispatching: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly repo: Repository,
    private readonly mailer: Mailer,
    private readonly interpreter: ReplyInterpreter,
    private readonly opts: ServiceOptions,
  ) {
    this.now = opts.now ?? (() => new Date().toISOString());
  }

  // ---------------------------------------------------------------- start

  /**
   * Validates the workbook and, only if valid, creates the campaign and sends initial offers.
   * Idempotent: the same key (default = file hash) returns the existing campaign without re-sending.
   */
  async startCampaign(
    bytes: Uint8Array,
    idempotencyKey?: string,
  ): Promise<{ ok: true; created: boolean; campaign: StoredCampaign } | { ok: false; validation: WorkbookValidationResult }> {
    const validation = validateWorkbookBuffer(bytes);
    if (!validation.valid) return { ok: false, validation };

    const startKey = idempotencyKey?.trim() || `file:${createHash("sha256").update(bytes).digest("hex")}`;
    const existing = await this.repo.findCampaignByStartKey(startKey);
    if (existing) {
      await this.dispatchOutbox(); // finish any sends a crashed first attempt left behind
      return { ok: true, created: false, campaign: existing };
    }

    const now = this.now();
    const id = `CMP-${createHash("sha256").update(startKey).digest("hex").slice(0, 10).toUpperCase()}`;
    const creators = new Map(validation.creators.map((c) => [c.creatorId, c]));
    const records: InvitationRecord[] = [];
    const outbox: OutboxEntry[] = [];
    for (const inv of validation.invitations) {
      const res = step(createRecord(id, creators.get(inv.creatorId)!, inv, now), { type: "START" }, this.ctx(now));
      records.push(res.record);
      outbox.push(...res.emails.map((e) => this.toOutbox(id, inv.inviteId, e, now)));
    }
    const campaign: StoredCampaign = {
      id,
      name: [...new Set(validation.invitations.map((i) => i.campaign))].join(", "),
      createdAt: now,
      startKey,
      inviteIds: validation.invitations.map((i) => i.inviteId),
      managerEmails: [...new Set(validation.invitations.map((i) => i.managerEmail.toLowerCase()))],
      status: "ACTIVE",
      completedAt: null,
      summarySentAt: null,
    };
    try {
      await this.repo.createCampaign(campaign, records, outbox);
    } catch (e) {
      if (e instanceof ConflictError) {
        const raced = await this.repo.findCampaignByStartKey(startKey);
        if (raced) return { ok: true, created: false, campaign: raced };
      }
      throw e;
    }
    await this.dispatchOutbox();
    return { ok: true, created: true, campaign };
  }

  // ---------------------------------------------------------------- events

  async handleReply(
    campaignId: string,
    inviteId: string,
    input: { body: string; messageId?: string; interpretation?: unknown },
  ): Promise<EngineResult> {
    // Only what the creator newly wrote is read: quoted earlier emails and signatures are removed
    // on every path (email, API, simulator), so old amounts / phone numbers never become terms.
    const body = stripQuotedReply(String(input.body ?? "").slice(0, 20_000));
    // Without a caller-supplied id every call is treated as a new reply (a creator may legitimately
    // send the same words twice). Callers that retry must pass a stable messageId to be deduplicated.
    const messageId = input.messageId?.trim() || `in-${randomUUID()}`;

    return this.applyEvent(campaignId, inviteId, async (record) => {
      let interpretation: unknown;
      if (input.interpretation !== undefined && this.opts.allowInjectedInterpretation) {
        interpretation = input.interpretation;
      } else if (record.messages.some((m) => m.id === messageId)) {
        interpretation = { intent: "UNCLEAR", requested_fee: null, reason: "Duplicate delivery; not interpreted.", confidence: 1 };
      } else if (isTerminal(record.status)) {
        // Finished invitation: no AI call. A late opt-out must still be recognised and recorded.
        interpretation = simulateInterpretation(body);
      } else {
        try {
          // The AI's fee must actually appear in the creator's text; otherwise it is not trusted.
          interpretation = groundInterpretation(await this.interpreter.interpret(body, record), body);
        } catch {
          interpretation = null; // AI failure → engine treats as UNCLEAR
        }
      }
      return { type: "REPLY", messageId, body, interpretation };
    });
  }

  async handleTimeout(campaignId: string, inviteId: string): Promise<EngineResult> {
    return this.applyEvent(campaignId, inviteId, async () => ({ type: "NO_REPLY_TIMEOUT" }));
  }

  /** Fires NO_REPLY_TIMEOUT for every invitation whose wait period has passed. Safe to call repeatedly (e.g. cron). */
  async runDueFollowUps(campaignId?: string): Promise<{ processed: string[] }> {
    const campaign = campaignId ? await this.repo.getCampaign(campaignId) : await this.repo.getLatestCampaign();
    if (!campaign) return { processed: [] };
    const now = this.now();
    const processed: string[] = [];
    for (const r of await this.repo.listRecords(campaign.id)) {
      if (isFollowUpDue(r, now, this.opts.followUpWaitMs)) {
        await this.handleTimeout(campaign.id, r.inviteId);
        processed.push(r.inviteId);
      }
    }
    return { processed };
  }

  /** Simulation: plays a scripted creator action against one invitation. */
  async simulate(campaignId: string, inviteId: string, action: SimAction): Promise<EngineResult> {
    if (action === "NO_REPLY") return this.handleTimeout(campaignId, inviteId);
    const record = await this.repo.getRecord(campaignId, inviteId);
    if (!record) throw new NotFoundError(`Invitation ${inviteId}`);
    return this.handleReply(campaignId, inviteId, { body: simReplyText(action, record.creator) });
  }

  /** Simulation: plays the scripted demo across every invitation that is still open. */
  async runDemo(campaignId: string): Promise<{ steps: number }> {
    const campaign = await this.requireCampaign(campaignId);
    let steps = 0;
    for (const [idx, inviteId] of campaign.inviteIds.entries()) {
      for (const action of DEMO_SCRIPT[idx % DEMO_SCRIPT.length]) {
        const r = await this.repo.getRecord(campaignId, inviteId);
        if (!r || isTerminal(r.status)) break;
        await this.simulate(campaignId, inviteId, action);
        steps++;
      }
    }
    return { steps };
  }

  // ---------------------------------------------------------------- reads

  async getCampaignView(campaignId?: string): Promise<CampaignView | null> {
    const campaign = campaignId ? await this.repo.getCampaign(campaignId) : await this.repo.getLatestCampaign();
    if (!campaign) return null;
    const records = await this.repo.listRecords(campaign.id);
    return { campaign, records, stats: computeStats(records) };
  }

  async getRecord(campaignId: string, inviteId: string) {
    return this.repo.getRecord(campaignId, inviteId);
  }

  async listOutbox(campaignId?: string) {
    return this.repo.listOutbox(campaignId ? { campaignId } : {});
  }

  async reset() {
    await this.repo.reset();
  }

  // ---------------------------------------------------------------- outbox

  /**
   * Delivers ready outbox emails. Each batch is *claimed* in storage first, so concurrent calls —
   * in this process or on other server instances — never send the same email twice.
   */
  async dispatchOutbox(): Promise<{ sent: number; failed: number }> {
    const run = this.dispatching.then(async () => {
      let sent = 0;
      let failed = 0;
      for (let round = 0; round < 20; round++) {
        const batch = await this.repo.claimOutbox(25, SEND_LEASE_MS, this.now());
        if (batch.length === 0) break;
        for (const entry of batch) {
          // Suppression check at the last possible moment: an opt-out that arrived after this
          // email was queued still stops it.
          if (entry.email.audience === "CREATOR" && entry.inviteId !== SUMMARY_INVITE_ID) {
            const rec = await this.repo.getRecord(entry.campaignId, entry.inviteId);
            if (rec?.optedOut) {
              await this.repo.updateOutbox({
                ...entry,
                status: "FAILED",
                failureKind: "SUPPRESSED",
                lastError: "Not sent: the creator opted out of emails.",
                claimedUntil: null,
              });
              continue;
            }
          }
          try {
            const { providerId } = await this.mailer.send(entry.email);
            await this.repo.updateOutbox({ ...entry, status: "SENT", attempts: entry.attempts + 1, sentAt: this.now(), providerId, lastError: null, claimedUntil: null, failureKind: null });
            sent++;
          } catch (e) {
            const attempts = entry.attempts + 1;
            const err = e as { message?: string; retryable?: boolean; kind?: string };
            const retryable = err?.retryable !== false; // unknown errors are treated as temporary
            const giveUp = !retryable || attempts >= MAX_SEND_ATTEMPTS;
            await this.repo.updateOutbox({
              ...entry,
              attempts,
              status: giveUp ? "FAILED" : "PENDING",
              failureKind: !giveUp ? null : err?.kind === "BLOCKED" ? "BLOCKED" : retryable ? "RETRIES_EXHAUSTED" : "PERMANENT",
              lastError: e instanceof Error ? e.message : String(e),
              claimedUntil: null,
            });
            failed++;
          }
        }
        if (failed) break; // leave remaining retries for the next dispatch instead of hammering a failing provider
      }
      return { sent, failed };
    });
    this.dispatching = run.catch(() => undefined);
    return run;
  }

  /**
   * Puts failed emails back in the queue and sends them now. Emails stopped because the creator
   * opted out are never retried. Safe to call repeatedly: each email still has its fixed
   * idempotency key, so a retry can never produce a second copy.
   */
  async retryFailedEmails(campaignId: string): Promise<{ requeued: number; sent: number; failed: number }> {
    await this.requireCampaign(campaignId);
    const failed = (await this.repo.listOutbox({ campaignId, status: "FAILED" })).filter((o) => o.failureKind !== "SUPPRESSED");
    for (const o of failed) {
      await this.repo.updateOutbox({ ...o, status: "PENDING", attempts: 0, failureKind: null, claimedUntil: null });
    }
    const res = await this.dispatchOutbox();
    return { requeued: failed.length, ...res };
  }

  async storageHealth() {
    return this.repo.healthCheck();
  }

  // ---------------------------------------------------------------- inbox

  /**
   * Reads recent received emails and feeds every genuine creator reply to the rules engine.
   * Safe to run as often as you like: each email is processed once (matched by Message-ID).
   */
  async pollInbox(campaignId?: string): Promise<InboxPollResult | { skipped: string }> {
    if (!this.opts.inbox) return { skipped: "Inbox reading is off in simulation mode." };
    const campaign = campaignId ? await this.repo.getCampaign(campaignId) : await this.repo.getLatestCampaign();
    if (!campaign) return { skipped: "No campaign yet." };
    const since = new Date(Date.parse(campaign.createdAt) - 24 * 3_600_000);
    const known = new Set((await this.repo.listRecords(campaign.id)).flatMap((r) => r.messages.map((m) => m.id)));
    const emails = await this.opts.inbox.fetchSince(since, 50, known);
    const result: InboxPollResult = { checked: emails.length, processed: [], alreadyProcessed: 0, skipped: [] };
    for (const email of emails) this.addOutcome(result, email, await this.processInbound(campaign.id, email));
    return result;
  }

  /** One received email (e.g. from the Resend webhook) for the latest campaign. Idempotent. */
  async handleInboundEmail(email: InboundEmail): Promise<InboxPollResult | { skipped: string }> {
    const campaign = await this.repo.getLatestCampaign();
    if (!campaign) return { skipped: "No campaign yet." };
    const result: InboxPollResult = { checked: 1, processed: [], alreadyProcessed: 0, skipped: [] };
    this.addOutcome(result, email, await this.processInbound(campaign.id, email));
    return result;
  }

  private addOutcome(result: InboxPollResult, email: InboundEmail, o: InboundOutcome) {
    if (o.kind === "processed") result.processed.push(o.item);
    else if (o.kind === "duplicate") result.alreadyProcessed++;
    else result.skipped.push({ from: email.from, subject: email.subject, reason: o.reason });
  }

  private async processInbound(campaignId: string, email: InboundEmail): Promise<InboundOutcome> {
    const records = await this.repo.listRecords(campaignId);
    const decision = classifyInbound(email, records, this.opts.brandEmail);
    if (decision.action === "SKIP") return { kind: "skipped", reason: decision.reason };
    const record = records.find((r) => r.inviteId === decision.inviteId)!;
    if (record.messages.some((m) => m.id === email.messageId)) return { kind: "duplicate" };
    const res = await this.handleReply(campaignId, decision.inviteId, { body: decision.body, messageId: email.messageId });
    return { kind: "processed", item: { inviteId: decision.inviteId, rule: res.decision.rule, summary: res.decision.summary } };
  }

  // ---------------------------------------------------------------- report

  /** Current state of the final report: preview lines, whether complete, and delivery status. */
  async getReport(campaignId?: string): Promise<CampaignReport | null> {
    const campaign = campaignId ? await this.repo.getCampaign(campaignId) : await this.repo.getLatestCampaign();
    if (!campaign) return null;
    const records = await this.repo.listRecords(campaign.id);
    const summaries = (await this.repo.listOutbox({ campaignId: campaign.id })).filter((o) => o.email.kind === "SUMMARY");
    return {
      campaignId: campaign.id,
      complete: isCampaignComplete(records),
      remaining: records.filter((r) => !isTerminal(r.status)).map((r) => r.inviteId),
      subject: SUMMARY_SUBJECT,
      lines: records.map(summaryLine),
      emails: summaries.map((o) => ({ to: o.email.to, body: o.email.body, status: o.status, queuedAt: o.createdAt, sentAt: o.sentAt })),
    };
  }

  /**
   * Sends the summary if the campaign is complete (no-op if it was already sent).
   * Normally this happens automatically; this is for an explicit retry from the API.
   */
  async sendReport(campaignId: string): Promise<CampaignReport> {
    await this.requireCampaign(campaignId);
    if (await this.queueSummaryIfComplete(campaignId)) await this.dispatchOutbox();
    return (await this.getReport(campaignId))!;
  }

  // ---------------------------------------------------------------- internals

  private ctx(now: string) {
    return { now, brandEmail: this.opts.brandEmail };
  }

  private toOutbox(campaignId: string, inviteId: string, email: EmailMessage, now: string): OutboxEntry {
    return {
      key: email.idempotencyKey!,
      campaignId,
      inviteId,
      email,
      status: "PENDING",
      attempts: 0,
      lastError: null,
      createdAt: now,
      sentAt: null,
      providerId: null,
    };
  }

  private async requireCampaign(id: string) {
    const c = await this.repo.getCampaign(id);
    if (!c) throw new NotFoundError(`Campaign ${id}`);
    return c;
  }

  /** Load → engine step → save (optimistic version check, retried on conflict) → deliver emails. */
  private async applyEvent(
    campaignId: string,
    inviteId: string,
    buildEvent: (r: InvitationRecord) => Promise<EngineEvent>,
  ): Promise<EngineResult> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const record = await this.repo.getRecord(campaignId, inviteId);
      if (!record) throw new NotFoundError(`Invitation ${inviteId} in campaign ${campaignId}`);
      const event = await buildEvent(record);
      const now = this.now();
      const res = step(record, event, this.ctx(now));
      let saved: InvitationRecord;
      try {
        saved = await this.repo.saveRecord(
          res.record,
          record.version,
          res.emails.map((e) => this.toOutbox(campaignId, inviteId, e, now)),
        );
      } catch (e) {
        if (e instanceof ConflictError && attempt < 2) continue; // someone else updated it; re-run on fresh state
        throw e;
      }
      if (isTerminal(saved.status)) await this.queueSummaryIfComplete(campaignId);
      await this.dispatchOutbox();
      return { ...res, record: saved };
    }
    throw new ConflictError();
  }

  /**
   * When every invitation is final, queues the "Creator outreach summary" exactly once.
   * Safe under retries and races: the summary's outbox key is fixed per campaign + manager,
   * so a second attempt finds it already there. Returns true if the campaign is complete.
   */
  private async queueSummaryIfComplete(campaignId: string): Promise<boolean> {
    const campaign = await this.repo.getCampaign(campaignId);
    if (!campaign) return false;
    if (campaign.summarySentAt) return true;
    const records = await this.repo.listRecords(campaignId);
    if (!isCampaignComplete(records)) return false;
    const now = this.now();
    const emails = buildSummaryEmails(campaignId, records, this.opts.brandEmail, now);
    // Outbox first, then mark the campaign: a crash in between just re-adds the same (deduplicated) emails.
    await this.repo.addOutbox(emails.map((e) => this.toOutbox(campaignId, SUMMARY_INVITE_ID, e, now)));
    await this.repo.updateCampaign({ ...campaign, status: "COMPLETED", completedAt: campaign.completedAt ?? now, summarySentAt: now });
    return true;
  }
}
