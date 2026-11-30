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
export type EmailKind =
  | "INITIAL_OFFER"
  | "COUNTER_AT_MAX"
  | "CONFIRMATION"
  | "CLARIFICATION"
  | "REMINDER"
  | "DECLINE"
  | "OPT_OUT_ACK"
  | "ESCALATION_HOLD"
  | "CREATOR_REPLY";

export interface EmailMessage {
  id: string;
  direction: EmailDirection;
  kind: EmailKind;
  from: string;
  to: string;
  subject: string;
  body: string;
  sentAt: string; // ISO timestamp
}

/** Structured interpretation of a creator reply (output of the AI step). */
export interface ReplyInterpretation {
  intent: ReplyIntent;
  requested_fee: number | null;
  reason: string;
  confidence: number;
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
  lastActivity: string;
  createdAt: string;
  updatedAt: string;
}
