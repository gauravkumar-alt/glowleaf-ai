/**
 * Deterministic negotiation rules engine.
 *
 *   step(record, event, ctx) -> { record, emails, decision }
 *
 * Pure: no I/O, no clock, no randomness, no AI. The caller persists the new record and
 * delivers `emails` (each carries an idempotencyKey). The AI only supplies an
 * interpretation of a reply; it is validated and then the rules below decide everything.
 */
import {
  clarificationBody,
  confirmationBody,
  counterAtMaxBody,
  creatorSubject,
  declineBody,
  escalationBody,
  escalationHoldBody,
  escalationSubject,
  formatInr,
  initialOfferBody,
  reminderBody,
  type OutboundDraft,
} from "./emails";
import { normaliseInterpretation, type NormalisedInterpretation } from "./interpretation";
import {
  TERMINAL_STATUSES,
  type Creator,
  type Decision,
  type EmailMessage,
  type EscalationOutcome,
  type Invitation,
  type InvitationRecord,
  type InvitationStatus,
  type RuleId,
} from "./types";

/** Upper bound on emails to one creator: initial + counter + clarification + reminder + closing. */
export const MAX_CREATOR_EMAILS = 5;

export interface EngineContext {
  now: string; // ISO timestamp supplied by the caller (keeps the engine deterministic)
  brandEmail: string;
  /** Public dashboard URL; when set, escalation emails link straight to the invitation. */
  appUrl?: string;
}

export type EngineEvent =
  | { type: "START" }
  | {
      type: "REPLY";
      /** Unique id of the inbound email (the email Message-ID). Used to ignore duplicate deliveries. */
      messageId: string;
      body: string;
      /** Raw AI output. Validated here; anything malformed becomes UNCLEAR. */
      interpretation: unknown;
    }
  | { type: "NO_REPLY_TIMEOUT" }
  | {
      /** The brand manager records what they decided about an escalation. Never triggers an email. */
      type: "MANAGER_DECISION";
      outcome: EscalationOutcome;
      note: string;
      agreedFee: number | null;
    };

export interface EngineResult {
  record: InvitationRecord;
  emails: EmailMessage[];
  decision: Decision;
}

export const isTerminal = (s: InvitationStatus) => TERMINAL_STATUSES.includes(s);

export function createRecord(campaignId: string, creator: Creator, invitation: Invitation, now: string): InvitationRecord {
  return {
    inviteId: invitation.inviteId,
    campaignId,
    creator,
    invitation,
    status: "PENDING",
    initialOffer: creator.standardFee, // Rule 1
    currentOffer: creator.standardFee,
    negotiatedFee: null,
    emailsSent: 0,
    remindersSent: 0,
    clarificationsSent: 0,
    counteredAtMax: false,
    optedOut: false,
    escalationReason: null,
    messages: [],
    statusHistory: [{ from: null, to: "PENDING", at: now, note: "Invitation created" }],
    decisions: [],
    lastActivity: "Invitation created",
    createdAt: now,
    updatedAt: now,
    version: 0,
  };
}

/** True when we have emailed the creator and they have not replied since. */
export function isAwaitingReply(r: InvitationRecord): boolean {
  if (isTerminal(r.status) || r.emailsSent === 0) return false;
  const creatorMsgs = r.messages.filter((m) => m.audience === "CREATOR");
  return creatorMsgs.at(-1)?.direction === "OUTBOUND";
}

/** True when a NO_REPLY_TIMEOUT event should be fired for this record. */
export function isFollowUpDue(r: InvitationRecord, now: string, waitMs: number): boolean {
  if (!isAwaitingReply(r)) return false;
  const lastOut = r.messages.filter((m) => m.audience === "CREATOR").at(-1)!;
  return Date.parse(now) - Date.parse(lastOut.sentAt) >= waitMs;
}

// ---------------------------------------------------------------------------

export function step(input: InvitationRecord, event: EngineEvent, ctx: EngineContext): EngineResult {
  const r: InvitationRecord = structuredClone(input);
  const emails: EmailMessage[] = [];

  const decide = (rule: RuleId, summary: string, extra: Partial<Decision> = {}): EngineResult => {
    const decision: Decision = { at: ctx.now, event: event.type, rule, summary, ...extra };
    r.decisions.push(decision);
    r.lastActivity = summary;
    r.updatedAt = ctx.now;
    return { record: r, emails, decision };
  };

  const setStatus = (to: InvitationStatus, note: string) => {
    if (r.status === to) return;
    r.statusHistory.push({ from: r.status, to, at: ctx.now, note });
    r.status = to;
  };

  const send = (draft: OutboundDraft) => {
    // Hard safety net: terminal invitations and opted-out creators never get creator emails.
    if (draft.audience === "CREATOR" && (r.optedOut || r.emailsSent >= MAX_CREATOR_EMAILS)) return;
    const seq = r.messages.length + 1;
    const msg: EmailMessage = {
      id: `${r.inviteId}-${seq}`,
      direction: "OUTBOUND",
      audience: draft.audience,
      kind: draft.kind,
      from: ctx.brandEmail,
      to: draft.to,
      subject: draft.subject,
      body: draft.body,
      sentAt: ctx.now,
      idempotencyKey: `${r.campaignId}:${r.inviteId}:${seq}:${draft.kind}`,
      ...(draft.audience === "CREATOR" ? { threadId: `${r.campaignId}:${r.inviteId}` } : {}),
    };
    r.messages.push(msg);
    emails.push(msg);
    if (draft.audience === "CREATOR") r.emailsSent += 1;
  };

  const toCreator = (kind: OutboundDraft["kind"], body: string) =>
    send({ kind, audience: "CREATOR", to: r.creator.email, subject: creatorSubject(r.inviteId, r.emailsSent > 0), body });

  // ---- START -------------------------------------------------------------
  if (event.type === "START") {
    if (r.emailsSent > 0 || isTerminal(r.status)) {
      return decide("IGNORED_ALREADY_STARTED", "Start ignored: invitation already sent");
    }
    toCreator("INITIAL_OFFER", initialOfferBody(r));
    return decide("R1_INITIAL_OFFER", `Initial offer sent at standard fee ${formatInr(r.initialOffer)}`);
  }

  // ---- MANAGER_DECISION --------------------------------------------------
  if (event.type === "MANAGER_DECISION") {
    if (r.status !== "ESCALATED") return decide("IGNORED_NOT_ESCALATED", `Decision ignored: invitation is ${r.status}, not escalated`);
    const fee = typeof event.agreedFee === "number" && Number.isFinite(event.agreedFee) && event.agreedFee > 0 ? Math.round(event.agreedFee) : null;
    r.escalationDecision = { outcome: event.outcome, note: String(event.note ?? "").trim().slice(0, 2000), agreedFee: fee, decidedAt: ctx.now };
    const label = event.outcome === "APPROVED" ? "approved the terms" : event.outcome === "REJECTED" ? "rejected the terms" : "recorded a decision";
    const feeText = fee !== null ? ` at ${formatInr(fee)}${fee > r.creator.maxFee ? " (above the approved maximum)" : ""}` : "";
    return decide("MANAGER_DECISION_RECORDED", `Manager ${label}${feeText}`);
  }

  // ---- NO_REPLY_TIMEOUT --------------------------------------------------
  if (event.type === "NO_REPLY_TIMEOUT") {
    if (isTerminal(r.status)) return decide("IGNORED_TERMINAL", `Timeout ignored: invitation is ${r.status}`);
    if (!isAwaitingReply(r)) return decide("IGNORED_NOT_STARTED", "Timeout ignored: not waiting on the creator");
    if (r.remindersSent === 0) {
      toCreator("REMINDER", reminderBody(r));
      r.remindersSent = 1;
      return decide("R10_SEND_REMINDER", "No reply: one reminder sent");
    }
    setStatus("NO_RESPONSE", "No reply after reminder");
    return decide("R11_MARK_NO_RESPONSE", "No reply after reminder: marked NO_RESPONSE");
  }

  // ---- REPLY -------------------------------------------------------------
  if (r.messages.some((m) => m.id === event.messageId)) {
    return decide("IGNORED_DUPLICATE", "Duplicate reply ignored");
  }
  const interp = normaliseInterpretation(event.interpretation);
  r.messages.push({
    id: event.messageId,
    direction: "INBOUND",
    audience: "CREATOR",
    kind: "CREATOR_REPLY",
    from: r.creator.email,
    to: ctx.brandEmail,
    subject: creatorSubject(r.inviteId, true),
    body: event.body,
    sentAt: ctx.now,
    interpretation: { intent: interp.intent, requested_fee: interp.requested_fee, reason: interp.reason, confidence: interp.confidence },
  });
  const meta = { intent: interp.intent, requestedFee: interp.requested_fee };

  if (isTerminal(r.status)) {
    if (interp.intent === "OPT_OUT" && !r.optedOut) {
      // Late opt-out: the status stays as it was, but this creator is never emailed again.
      r.optedOut = true;
      return decide("R12_OPT_OUT", `Late opt-out recorded (invitation was ${r.status}): no further emails`, meta);
    }
    return decide("IGNORED_TERMINAL", `Reply recorded; no action because invitation is ${r.status}`, meta);
  }

  return handleReply(interp);

  function handleReply(i: NormalisedInterpretation): EngineResult {
    const fee = i.requested_fee;
    switch (i.intent) {
      case "OPT_OUT": // Rule 12 — stop immediately, no acknowledgement email.
        r.optedOut = true;
        setStatus("DECLINED", "Creator opted out");
        return decide("R12_OPT_OUT", "Creator asked not to be emailed: all emails stopped", meta);

      case "REQUEST_EXCLUSIVITY":
      case "REQUEST_AD_USAGE_RIGHTS": // Rule 13
        return escalate(
          i.intent === "REQUEST_EXCLUSIVITY"
            ? "Creator requested exclusivity terms, which are not in the campaign brief."
            : "Creator requested paid-ad / content usage rights terms, which are not in the campaign brief.",
        );

      case "ACCEPT":
        if (fee !== null && fee > r.currentOffer) return handleFeeRequest(fee); // "yes, for ₹X" is really a counter
        // A "yes" naming LESS than we offered is most likely a misread or an old amount: never deal on it.
        if (fee !== null && fee < r.currentOffer) return askClarificationOrDecline();
        return confirm(r.currentOffer, "R2_ACCEPT_CONFIRM");

      case "COUNTEROFFER":
        if (fee === null) return askClarificationOrDecline(); // wants more but named no amount
        return handleFeeRequest(fee);

      case "REJECT":
        if (fee !== null && fee > r.currentOffer && !r.counteredAtMax) return handleFeeRequest(fee);
        return decline(r.counteredAtMax ? "ABOVE_MAX" : "REJECTED");

      case "UNCLEAR":
      default:
        return askClarificationOrDecline();
    }
  }

  function handleFeeRequest(fee: number): EngineResult {
    // Asking for exactly what is on the table is an acceptance of that fee.
    if (fee === r.currentOffer) return confirm(fee, "R2_ACCEPT_CONFIRM");
    // Asking for LESS than what is on the table is not how negotiation works; it is far more likely
    // a misread (old/quoted amount). Safer to ask than to lock in a deal on it.
    if (fee < r.currentOffer) return askClarificationOrDecline();
    if (fee <= r.creator.maxFee) {
      return confirm(fee, "R3_ACCEPT_REQUESTED_WITHIN_MAX"); // Rule 3
    }
    if (!r.counteredAtMax) {
      // Rule 4 — counter once at the approved maximum.
      r.counteredAtMax = true;
      r.currentOffer = r.creator.maxFee;
      setStatus("NEGOTIATING", `Countered at maximum ${formatInr(r.creator.maxFee)}`);
      toCreator("COUNTER_AT_MAX", counterAtMaxBody(r, fee, r.creator.maxFee));
      return decide(
        "R4_COUNTER_AT_MAX",
        `Creator asked ${formatInr(fee)} (above max): countered once at ${formatInr(r.creator.maxFee)}`,
        meta,
      );
    }
    return decline("ABOVE_MAX"); // Rule 6
  }

  function confirm(fee: number, rule: RuleId): EngineResult {
    if (fee > r.creator.maxFee) {
      // Rule 5 — unreachable by construction, but never exceed the maximum.
      return escalate(`Internal guard: attempted to confirm ${formatInr(fee)} above maximum ${formatInr(r.creator.maxFee)}.`, "R5_GUARD_ESCALATE");
    }
    r.negotiatedFee = fee;
    r.currentOffer = fee;
    setStatus("CONFIRMED", `Deal confirmed at ${formatInr(fee)}`);
    toCreator("CONFIRMATION", confirmationBody(r, fee));
    return decide(rule, `Deal confirmed at ${formatInr(fee)}`, meta);
  }

  function decline(kind: "ABOVE_MAX" | "REJECTED"): EngineResult {
    setStatus("DECLINED", kind === "ABOVE_MAX" ? "Creator insisted on a fee above maximum" : "Creator declined");
    toCreator("DECLINE", declineBody(r, kind));
    return kind === "ABOVE_MAX"
      ? decide("R6_DECLINE_ABOVE_MAX", "Creator refused the maximum offer: declined politely", meta)
      : decide("R6_DECLINE_REJECTED", "Creator declined the offer", meta);
  }

  function askClarificationOrDecline(): EngineResult {
    if (r.clarificationsSent === 0) {
      r.clarificationsSent = 1;
      setStatus("NEGOTIATING", "Asked creator to clarify");
      toCreator("CLARIFICATION", clarificationBody(r));
      return decide("R8_ASK_CLARIFICATION", "Reply was unclear: asked for clarification once", meta);
    }
    setStatus("DECLINED", "Reply still unclear after clarification");
    return decide("R9_DECLINE_STILL_UNCLEAR", "Reply still unclear after clarification: marked DECLINED", meta);
  }

  function escalate(reason: string, rule: RuleId = "R13_ESCALATE"): EngineResult {
    r.escalationReason = reason;
    toCreator("ESCALATION_HOLD", escalationHoldBody(r));
    setStatus("ESCALATED", reason);
    send({
      kind: "ESCALATION",
      audience: "MANAGER",
      to: r.invitation.managerEmail,
      subject: escalationSubject(r.inviteId),
      body: escalationBody(r, event.type === "REPLY" ? event.body : "", reason, ctx.appUrl),
    });
    return decide(rule, `Escalated to manager: ${reason}`, meta);
  }
}
