/**
 * Core domain types for Glowleaf AI.
 * These are framework-free: no React, no Next.js, no database client.
 * Every later module (validation, rules engine, AI parser, store) speaks these types.
 */

export const INVITATION_STATUSES = [
  "PENDING",
  "NEGOTIATING",
  "CONFIRMED",
  "DECLINED",
  "NO_RESPONSE",
  "ESCALATED",
] as const;
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];

/** Statuses after which no creator email may ever be sent again. */
export const TERMINAL_STATUSES: readonly InvitationStatus[] = [
  "CONFIRMED",
  "DECLINED",
  "NO_RESPONSE",
  "ESCALATED",
];

export const REPLY_INTENTS = [
  "ACCEPT",
  "COUNTEROFFER",
  "REJECT",
  "UNCLEAR",
  "REQUEST_EXCLUSIVITY",
  "REQUEST_AD_USAGE_RIGHTS",
  "OPT_OUT",
] as const;
export type ReplyIntent = (typeof REPLY_INTENTS)[number];

/** Row from the "Creators" sheet. Fees are whole rupees. */
export interface Creator {
  creatorId: string;
  name: string;
  email: string;
  niche: string;
  standardFee: number;
  maxFee: number;
}

/** Row from the "Invitations" sheet. */
export interface Invitation {
  inviteId: string;
  creatorId: string;
  campaign: string;
  product: string;
  deliverables: string;
  postingDeadline: string;
  managerEmail: string;
}

export type EmailDirection = "OUTBOUND" | "INBOUND";
export type EmailAudience = "CREATOR" | "MANAGER";
export type EmailKind =
  | "INITIAL_OFFER"
  | "COUNTER_AT_MAX"
  | "CONFIRMATION"
  | "CLARIFICATION"
  | "REMINDER"
  | "DECLINE"
  | "ESCALATION_HOLD" // neutral "we'll get back to you" to the creator
  | "ESCALATION" // to the brand manager
  | "SUMMARY" // final outreach summary to the brand manager
  | "CREATOR_REPLY";

export interface EmailMessage {
  id: string;
  direction: EmailDirection;
  audience: EmailAudience;
  kind: EmailKind;
  from: string;
  to: string;
  subject: string;
  body: string;
  sentAt: string; // ISO timestamp
  /** Unique key so a retried send can be detected and skipped. Outbound only. */
  idempotencyKey?: string;
  /** Groups all emails with one creator into a single email conversation (campaignId:inviteId). */
  threadId?: string;
  /** For inbound replies: the validated AI interpretation the rules engine acted on. */
  interpretation?: ReplyInterpretation;
}

/** Structured interpretation of a creator reply (output of the AI step). */
export interface ReplyInterpretation {
  intent: ReplyIntent;
  requested_fee: number | null;
  reason: string;
  confidence: number;
}

/** Which negotiation rule fired. Numbers match the rules in the brief. */
export type RuleId =
  | "R1_INITIAL_OFFER"
  | "R2_ACCEPT_CONFIRM"
  | "R3_ACCEPT_REQUESTED_WITHIN_MAX"
  | "R4_COUNTER_AT_MAX"
  | "R6_DECLINE_ABOVE_MAX"
  | "R6_DECLINE_REJECTED"
  | "R8_ASK_CLARIFICATION"
  | "R9_DECLINE_STILL_UNCLEAR"
  | "R10_SEND_REMINDER"
  | "R11_MARK_NO_RESPONSE"
  | "R12_OPT_OUT"
  | "R13_ESCALATE"
  | "R5_GUARD_ESCALATE"
  | "IGNORED_TERMINAL"
  | "IGNORED_DUPLICATE"
  | "IGNORED_NOT_STARTED"
  | "IGNORED_ALREADY_STARTED"
  | "MANAGER_DECISION_RECORDED"
  | "IGNORED_NOT_ESCALATED";

export interface Decision {
  at: string;
  event: "START" | "REPLY" | "NO_REPLY_TIMEOUT" | "MANAGER_DECISION";
  rule: RuleId;
  summary: string;
  intent?: ReplyIntent;
  requestedFee?: number | null;
}

export interface StatusChange {
  from: InvitationStatus | null;
  to: InvitationStatus;
  at: string;
  note: string;
}

/** The tracked negotiation state for one invitation. */
export interface InvitationRecord {
  inviteId: string;
  campaignId: string;
  creator: Creator;
  invitation: Invitation;
  status: InvitationStatus;
  initialOffer: number;
  currentOffer: number;
  negotiatedFee: number | null;
  emailsSent: number;
  remindersSent: number;
  clarificationsSent: number;
  counteredAtMax: boolean;
  optedOut: boolean;
  escalationReason: string | null;
  messages: EmailMessage[];
  statusHistory: StatusChange[];
  decisions: Decision[];
  lastActivity: string;
  createdAt: string;
  updatedAt: string;
  /** Optimistic-concurrency counter, incremented by the store on every save. */
  version: number;
  /**
   * The brand manager's decision on an escalated invitation, recorded for the team.
   * Informational only: the agent never emails or negotiates based on it, and the status stays ESCALATED.
   */
  escalationDecision?: EscalationDecision | null;
}

export type EscalationOutcome = "APPROVED" | "REJECTED" | "OTHER";

export interface EscalationDecision {
  outcome: EscalationOutcome;
  note: string;
  /** Fee the manager agreed directly with the creator, if any (may differ from the agent's limits). */
  agreedFee: number | null;
  decidedAt: string;
}
