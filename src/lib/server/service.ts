/**
 * Campaign service: the only place that combines validation, the rules engine,
 * storage, the AI interpreter and the mailer. API routes are thin wrappers around it.
 */
import { createHash, randomUUID } from "node:crypto";
import { createRecord, isFollowUpDue, isTerminal, step, type EngineEvent, type EngineResult } from "@/lib/domain/engine";
import { buildSummaryEmails, isCampaignComplete, SUMMARY_SUBJECT, summaryLine } from "@/lib/domain/report";
import { DEMO_SCRIPT, simReplyText, type SimAction } from "@/lib/domain/sim-scenarios";
import type { EmailMessage, EscalationOutcome, InvitationRecord } from "@/lib/domain/types";
import { explain, validateWorkbookBuffer, type ValidationIssue, type WorkbookValidationResult } from "@/lib/domain/workbook";
import { matchInbound, sameMailbox, stripQuotedReply, type CampaignCandidates } from "@/lib/domain/inbound";
import { groundInterpretation } from "@/lib/domain/interpretation";
import { simulateInterpretation } from "@/lib/domain/sim-interpreter";
import type { Mailer, ReplyInterpreter } from "./adapters";
import type { InboundEmail } from "@/lib/domain/inbound";
import type { InboxReader } from "./inbox";
import { ConflictError, type OutboxEntry, type Repository, type ReviewItem, type StoredCampaign } from "./store/types";

export interface ServiceOptions {
  brandEmail: string;
  /** How long to wait for a reply before a reminder / NO_RESPONSE. */
  followUpWaitMs: number;
  /** Allows callers to pass a ready-made interpretation (automated tests in simulation mode only). */
  allowInjectedInterpretation: boolean;
  /** Where creator replies are read from (Resend inbound in live mode). Absent in simulation. */
  inbox?: InboxReader;
  /** Public dashboard URL (used for links in escalation emails). */
  appUrl?: string;
  /** EMAIL_REDIRECT_TO: the inbox that receives every email, so replies from it count as the creator's. */
  testInbox?: string;
  now?: () => string;
}

type InboundOutcome =
  | { kind: "processed"; items: InboxPollResult["processed"] }
  | { kind: "duplicate" }
  | { kind: "review"; reason: string }
  | { kind: "skipped"; reason: string };

export interface InboxPollResult {
  checked: number;
  processed: { inviteId: string; campaignId: string; rule: string; summary: string }[];
  alreadyProcessed: number;
  /** Emails that could not be matched safely and were put in the needs-review list. */
  needsReview: { from: string; subject: string; reason: string }[];
  /** Ignored on purpose: auto-replies, bounces, our own emails, empty replies. */
  skipped: { from: string; subject: string; reason: string }[];
}

/** Fingerprint of a campaign's data (not the file bytes), so a re-saved copy of the same list is recognised. */
const contentHashOf = (v: WorkbookValidationResult) =>
  createHash("sha256").update(JSON.stringify({ c: v.creators, i: v.invitations })).digest("hex");

const emptyPollResult = (checked: number): InboxPollResult => ({ checked, processed: [], alreadyProcessed: 0, needsReview: [], skipped: [] });
/** How many recent campaigns replies are matched against (covers late replies and opt-outs). */
const MATCH_CAMPAIGNS = 20;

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

export interface EmailActivityItem {
  id: string;
  at: string;
  direction: "OUTBOUND" | "INBOUND";
  kind: string;
  /** Recipient (outbound) or sender (inbound). */
  to: string;
  toName: string;
  subject: string;
  inviteId: string;
  campaignId: string;
  campaign: string;
  status: "SENT" | "SENDING" | "FAILED" | "RECEIVED";
  failure: string | null;
  /** Sent to the test inbox instead of `to` (EMAIL_REDIRECT_TO). */
  viaTestInbox: boolean;
  intent?: string | null;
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
  /**
   * Validates a workbook (pure checks) and adds warnings that need stored data:
   * the same data was already started as a campaign, or creators already have open invitations elsewhere.
   */
  async validateWorkbook(bytes: Uint8Array): Promise<WorkbookValidationResult> {
    const v = validateWorkbookBuffer(bytes, { today: this.now().slice(0, 10) });
    if (!v.valid) return v;
    return { ...v, warnings: [...v.warnings, ...(await this.startConflicts(v))] };
  }

  private async startConflicts(v: WorkbookValidationResult): Promise<ValidationIssue[]> {
    const out: ValidationIssue[] = [];
    const hash = contentHashOf(v);
    const campaigns = await this.repo.listCampaigns(MATCH_CAMPAIGNS);
    const same = campaigns.find((c) => c.contentHash === hash);
    if (same) {
      out.push(explain({ code: "ALREADY_STARTED", message: `This exact list of invitations was already started on ${same.createdAt.slice(0, 10)} as campaign ${same.id} (${same.name}).` }));
    }
    const emails = new Set(v.creators.map((c) => c.email.toLowerCase()));
    const clashes: string[] = [];
    for (const c of campaigns.filter((x) => x.status === "ACTIVE" && x.id !== same?.id)) {
      for (const r of await this.repo.listRecords(c.id)) {
        if (!isTerminal(r.status) && [...emails].some((e) => sameMailbox(e, r.creator.email))) clashes.push(`${r.creator.name} (${r.inviteId} in ${c.id})`);
      }
    }
    if (clashes.length) {
      out.push(explain({
        code: "OPEN_ELSEWHERE",
        message: `${clashes.length} creator invitation(s) are still open in another campaign: ${clashes.slice(0, 5).join(", ")}${clashes.length > 5 ? ", …" : ""}.`,
      }));
    }
    return out;
  }

  async startCampaign(
    bytes: Uint8Array,
    idempotencyKey?: string,
  ): Promise<{ ok: true; created: boolean; campaign: StoredCampaign; warnings: ValidationIssue[] } | { ok: false; validation: WorkbookValidationResult }> {
    const validation = validateWorkbookBuffer(bytes, { today: this.now().slice(0, 10) });
    if (!validation.valid) return { ok: false, validation };

    // Default key = the workbook's data, so a retried start (file or edited rows) never creates a second campaign.
    const startKey = idempotencyKey?.trim() || `data:${contentHashOf(validation)}`;
    const existing = await this.repo.findCampaignByStartKey(startKey);
    if (existing) {
      await this.dispatchOutbox(); // finish any sends a crashed first attempt left behind
      return { ok: true, created: false, campaign: existing, warnings: validation.warnings };
    }
    const warnings = [...validation.warnings, ...(await this.startConflicts(validation))];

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
      contentHash: contentHashOf(validation),
    };
    try {
      await this.repo.createCampaign(campaign, records, outbox);
    } catch (e) {
      if (e instanceof ConflictError) {
        const raced = await this.repo.findCampaignByStartKey(startKey);
        if (raced) return { ok: true, created: false, campaign: raced, warnings };
      }
      throw e;
    }
    await this.dispatchOutbox();
    return { ok: true, created: true, campaign, warnings };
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
          interpretation = groundInterpretation(await this.interpreter.interpret(body, record), body, record.currentOffer);
        } catch {
          interpretation = null; // AI failure → engine treats as UNCLEAR
        }
      }
      return { type: "REPLY", messageId, body, interpretation };
    });
  }

  /**
   * The brand manager records their decision on an escalated invitation. Stored for the team only:
   * no email is sent, the status stays ESCALATED, and the final summary is unaffected.
   */
  async recordEscalationDecision(
    campaignId: string,
    inviteId: string,
    input: { outcome: EscalationOutcome; note: string; agreedFee: number | null },
  ): Promise<EngineResult> {
    return this.applyEvent(campaignId, inviteId, async () => ({ type: "MANAGER_DECISION", ...input }));
  }

  async handleTimeout(campaignId: string, inviteId: string): Promise<EngineResult> {
    return this.applyEvent(campaignId, inviteId, async () => ({ type: "NO_REPLY_TIMEOUT" }));
  }

  /** Fires NO_REPLY_TIMEOUT for every invitation whose wait period has passed. Safe to call repeatedly (e.g. cron). */
  async runDueFollowUps(campaignId?: string): Promise<{ processed: string[] }> {
    // One campaign if asked, otherwise every campaign that is still running (not just the newest).
    const campaigns = campaignId
      ? [await this.repo.getCampaign(campaignId)].filter((c): c is StoredCampaign => c !== null)
      : (await this.repo.listCampaigns(MATCH_CAMPAIGNS)).filter((c) => c.status === "ACTIVE");
    const now = this.now();
    const processed: string[] = [];
    for (const campaign of campaigns) {
      for (const r of await this.repo.listRecords(campaign.id)) {
        if (isFollowUpDue(r, now, this.opts.followUpWaitMs)) {
          await this.handleTimeout(campaign.id, r.inviteId);
          processed.push(r.inviteId);
        }
      }
      // Safety net: if an earlier run stopped between "last invitation final" and "summary queued",
      // queue the summary now (it is deduplicated, so this never sends it twice).
      await this.queueSummaryIfComplete(campaign.id);
    }
    return { processed };
  }

  /**
   * Everything time-based in one safe call: read new replies, send due reminders / mark NO_RESPONSE,
   * deliver waiting emails. Idempotent: calling it early or twice never sends anything that is not due.
   */
  async tick() {
    const inbox = await this.pollInbox().catch((e: unknown) => ({ error: e instanceof Error ? e.message : String(e) }));
    const followUps = await this.runDueFollowUps();
    const delivery = await this.dispatchOutbox();
    return { inbox, followUps, delivery };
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

  /**
   * Every email the agent sent or received across recent campaigns, newest first:
   * when, what kind, who it was for, and whether it went out. Powers the Email activity page and pop-ups.
   */
  async emailActivity(limit = 60): Promise<{ emails: EmailActivityItem[]; totals: { sent: number; received: number; failed: number } }> {
    const items: EmailActivityItem[] = [];
    const test = this.opts.testInbox?.toLowerCase();
    // The preloaded sample was never emailed. Load every campaign's data at once (not one by one).
    const campaigns = (await this.repo.listCampaigns(MATCH_CAMPAIGNS)).filter((c) => c.startKey !== "glowleaf-sample-data-v1");
    const loaded = await Promise.all(
      campaigns.map(async (c) => ({ c, records: await this.repo.listRecords(c.id), outbox: await this.repo.listOutbox({ campaignId: c.id }) })),
    );
    for (const { c, records, outbox } of loaded) {
      const byInvite = new Map(records.map((r) => [r.inviteId, r]));
      for (const o of outbox) {
        const r = byInvite.get(o.inviteId);
        const toManager = o.email.audience !== "CREATOR";
        items.push({
          id: `out:${o.key}`,
          at: o.sentAt ?? o.createdAt,
          direction: "OUTBOUND",
          kind: o.email.kind,
          to: o.email.to,
          toName: toManager ? "Brand manager" : (r?.creator.name ?? o.email.to),
          subject: o.email.subject,
          inviteId: o.inviteId,
          campaignId: c.id,
          campaign: c.name,
          status: o.status === "SENT" ? "SENT" : o.status === "FAILED" ? "FAILED" : "SENDING",
          failure: o.status === "FAILED" ? (o.failureKind ?? "ERROR") : null,
          viaTestInbox: Boolean(test) && o.status === "SENT" && o.email.to.toLowerCase() !== test,
        });
      }
      for (const r of records) {
        for (const m of r.messages) {
          if (m.direction !== "INBOUND") continue;
          items.push({
            id: `in:${c.id}:${m.id}`,
            at: m.sentAt,
            direction: "INBOUND",
            kind: m.kind,
            to: m.from,
            toName: r.creator.name,
            subject: m.subject,
            inviteId: r.inviteId,
            campaignId: c.id,
            campaign: c.name,
            status: "RECEIVED",
            failure: null,
            viaTestInbox: false,
            intent: m.interpretation?.intent ?? null,
          });
        }
      }
    }
    const totals = {
      sent: items.filter((e) => e.status === "SENT").length,
      received: items.filter((e) => e.status === "RECEIVED").length,
      failed: items.filter((e) => e.status === "FAILED").length,
    };
    return { emails: items.sort((x, y) => (x.at < y.at ? 1 : x.at > y.at ? -1 : 0)).slice(0, limit), totals };
  }

  async reset() {
    await this.repo.reset();
  }

  /** Adds the finished 12-creator sample campaign (every email already marked sent, nothing delivered). Idempotent. */
  async loadSampleCampaign() {
    const { seedSampleCampaign } = await import("./sample-run");
    return seedSampleCampaign(this.repo, this.now());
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

  /**
   * Asks the live AI reader to read one short sample reply. Confirms the key and model work
   * (a failure would silently fall back to the keyword reader, which this detects).
   */
  async aiHealth(): Promise<{ ok: boolean; detail: string }> {
    if (this.interpreter.mode !== "live") return { ok: true, detail: "keyword reader (no AI key set)" };
    const creator = { creatorId: "HC", name: "Health Check", email: "hc@example.com", niche: "Skincare", standardFee: 12000, maxFee: 15000 };
    const invitation = { inviteId: "HC-1", creatorId: "HC", campaign: "Health check", product: "Serum", deliverables: "1 Reel", postingDeadline: "2027-01-15", managerEmail: "m@example.com" };
    const record = step(createRecord("HEALTH", creator, invitation, this.now()), { type: "START" }, this.ctx(this.now())).record;
    const started = Date.now();
    try {
      const raw = (await this.interpreter.interpret("Yes, count me in!", record)) as { intent?: string; reason?: string } | null;
      const ms = Date.now() - started;
      if (typeof raw?.reason === "string" && raw.reason.startsWith("[keyword fallback")) {
        return { ok: false, detail: `AI call failed, keyword reader used instead: ${raw.reason.slice(19, 200)}` };
      }
      return raw?.intent === "ACCEPT"
        ? { ok: true, detail: `AI answered correctly in ${ms} ms` }
        : { ok: false, detail: `AI answered ${raw?.intent ?? "nothing"} to a clear acceptance` };
    } catch (e) {
      return { ok: false, detail: e instanceof Error ? e.message : String(e) };
    }
  }

  // ---------------------------------------------------------------- inbox

  /**
   * Reads recent received emails and feeds every genuine creator reply to the rules engine.
   * Safe to run as often as you like: each email is processed once (matched by Message-ID).
   */
  async pollInbox(): Promise<InboxPollResult | { skipped: string }> {
    if (!this.opts.inbox) return { skipped: "Inbox reading is off in simulation mode." };
    const campaigns = await this.repo.listCampaigns(MATCH_CAMPAIGNS);
    if (!campaigns.length) return { skipped: "No campaign yet." };
    const oldest = campaigns.reduce((m, c) => Math.min(m, Date.parse(c.createdAt)), Date.now());
    const known = await this.knownInboundIds(campaigns);
    const emails = await this.opts.inbox.fetchSince(new Date(oldest - 24 * 3_600_000), 50, known);
    const result = emptyPollResult(emails.length);
    for (const email of emails) this.addOutcome(result, email, await this.processInbound(email));
    return result;
  }

  /** One received email (e.g. from the Resend webhook), matched across all campaigns. Idempotent. */
  async handleInboundEmail(email: InboundEmail): Promise<InboxPollResult | { skipped: string }> {
    const result = emptyPollResult(1);
    this.addOutcome(result, email, await this.processInbound(email));
    return result;
  }

  // ---------------------------------------------------------------- needs review

  /** Open review items across recent campaigns, newest first. */
  async listReviewItems(): Promise<(ReviewItem & { queueCampaignId: string })[]> {
    const campaigns = await this.repo.listCampaigns(MATCH_CAMPAIGNS);
    return campaigns
      .flatMap((c) => (c.reviewQueue ?? []).filter((i) => i.status === "OPEN").map((i) => ({ ...i, queueCampaignId: c.id })))
      .sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt));
  }

  /** A human decided which invitation the email belongs to: process it as that creator's reply. */
  async assignReviewItem(itemId: string, target: { campaignId: string; inviteId: string }) {
    const { campaign, item } = await this.requireReviewItem(itemId);
    if (!(await this.repo.getRecord(target.campaignId, target.inviteId))) throw new NotFoundError(`Invitation ${target.inviteId} in campaign ${target.campaignId}`);
    const res = await this.handleReply(target.campaignId, target.inviteId, { body: item.body, messageId: item.id });
    await this.updateReviewItem(campaign.id, item.id, { status: "ASSIGNED", resolution: `Assigned to ${target.inviteId} (${target.campaignId}): ${res.decision.summary}` });
    return res;
  }

  async dismissReviewItem(itemId: string) {
    const { campaign, item } = await this.requireReviewItem(itemId);
    await this.updateReviewItem(campaign.id, item.id, { status: "DISMISSED", resolution: "Dismissed by manager" });
    return { dismissed: item.id };
  }

  // ---------------------------------------------------------------- inbound internals

  private async candidates(): Promise<{ campaigns: StoredCampaign[]; byCampaign: CampaignCandidates[] }> {
    const campaigns = await this.repo.listCampaigns(MATCH_CAMPAIGNS);
    const byCampaign = await Promise.all(campaigns.map(async (c) => ({ campaignId: c.id, records: await this.repo.listRecords(c.id) })));
    return { campaigns, byCampaign };
  }

  private async knownInboundIds(campaigns: StoredCampaign[]): Promise<Set<string>> {
    const ids = new Set<string>();
    for (const c of campaigns) {
      for (const r of await this.repo.listRecords(c.id)) for (const m of r.messages) ids.add(m.id);
      for (const i of c.reviewQueue ?? []) ids.add(i.id);
    }
    return ids;
  }

  private addOutcome(result: InboxPollResult, email: InboundEmail, o: InboundOutcome) {
    if (o.kind === "processed") result.processed.push(...o.items);
    else if (o.kind === "duplicate") result.alreadyProcessed++;
    else if (o.kind === "review") result.needsReview.push({ from: email.from, subject: email.subject, reason: o.reason });
    else result.skipped.push({ from: email.from, subject: email.subject, reason: o.reason });
  }

  private async processInbound(email: InboundEmail): Promise<InboundOutcome> {
    const { campaigns, byCampaign } = await this.candidates();
    if (!campaigns.length) return { kind: "skipped", reason: "No campaign yet." };
    const all = byCampaign.flatMap((c) => c.records);
    if (all.some((r) => r.messages.some((m) => m.id === email.messageId)) || campaigns.some((c) => (c.reviewQueue ?? []).some((i) => i.id === email.messageId))) {
      return { kind: "duplicate" };
    }

    const match = matchInbound(email, byCampaign, this.opts.brandEmail, { testInbox: this.opts.testInbox });
    if (match.action === "SKIP") return { kind: "skipped", reason: match.reason };

    if (match.action === "REPLY") {
      const res = await this.handleReply(match.campaignId, match.inviteId, { body: match.body, messageId: email.messageId });
      return { kind: "processed", items: [{ inviteId: match.inviteId, campaignId: match.campaignId, rule: res.decision.rule, summary: `${res.decision.summary} (matched by ${match.matchedBy})` }] };
    }

    // Could not be matched safely. An opt-out from a known creator is still honoured everywhere.
    if (simulateInterpretation(match.body).intent === "OPT_OUT") {
      const theirs = all.filter((r) => sameMailbox(email.from, r.creator.email));
      if (theirs.length) {
        const items = [];
        for (const r of theirs) {
          const res = await this.handleReply(r.campaignId, r.inviteId, { body: match.body, messageId: email.messageId });
          items.push({ inviteId: r.inviteId, campaignId: r.campaignId, rule: res.decision.rule, summary: "Opt-out applied to every invitation for this creator" });
        }
        return { kind: "processed", items };
      }
    }

    const queueCampaignId = match.suggestions[0]?.campaignId ?? campaigns[0].id;
    await this.addReviewItem(queueCampaignId, {
      id: email.messageId,
      receivedAt: email.date || this.now(),
      from: email.from,
      subject: email.subject,
      body: match.body,
      reason: match.reason,
      suggestions: match.suggestions,
      status: "OPEN",
    });
    return { kind: "review", reason: match.reason };
  }

  private async addReviewItem(campaignId: string, item: ReviewItem) {
    const c = await this.repo.getCampaign(campaignId);
    if (!c || (c.reviewQueue ?? []).some((i) => i.id === item.id)) return;
    await this.repo.updateCampaign({ ...c, reviewQueue: [...(c.reviewQueue ?? []), item] });
  }

  private async updateReviewItem(campaignId: string, itemId: string, patch: Partial<ReviewItem>) {
    const c = await this.repo.getCampaign(campaignId);
    if (!c) return;
    const reviewQueue = (c.reviewQueue ?? []).map((i) => (i.id === itemId ? { ...i, ...patch, resolvedAt: this.now() } : i));
    await this.repo.updateCampaign({ ...c, reviewQueue });
  }

  private async requireReviewItem(itemId: string) {
    for (const campaign of await this.repo.listCampaigns(MATCH_CAMPAIGNS)) {
      const item = (campaign.reviewQueue ?? []).find((i) => i.id === itemId);
      if (item) {
        if (item.status !== "OPEN") throw new ConflictError(`Review item already ${item.status.toLowerCase()}.`);
        return { campaign, item };
      }
    }
    throw new NotFoundError(`Review item ${itemId}`);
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
    return { now, brandEmail: this.opts.brandEmail, appUrl: this.opts.appUrl };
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
