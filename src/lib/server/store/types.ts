import type { EmailMessage, InvitationRecord } from "@/lib/domain/types";

export interface StoredCampaign {
  id: string;
  name: string;
  createdAt: string;
  /** Idempotency key of the "start campaign" request that created it. */
  startKey: string;
  inviteIds: string[];
  managerEmails: string[];
  status: "ACTIVE" | "COMPLETED";
  completedAt: string | null;
  summarySentAt: string | null;
  /** Received emails that could not be matched safely and wait for a human decision. */
  reviewQueue?: ReviewItem[];
  /** Fingerprint of the creators + invitations, to warn when the same list is started twice. */
  contentHash?: string;
}

export interface ReviewItem {
  /** The email's Message-ID (also used to ignore duplicate deliveries). */
  id: string;
  receivedAt: string;
  from: string;
  subject: string;
  /** The creator's new text (quoted history and signature removed). */
  body: string;
  reason: string;
  suggestions: { campaignId: string; inviteId: string }[];
  status: "OPEN" | "ASSIGNED" | "DISMISSED";
  resolvedAt?: string;
  resolution?: string;
}

export type OutboxStatus = "PENDING" | "SENDING" | "SENT" | "FAILED";

/**
 * Transactional outbox: emails are saved together with the state change that produced them,
 * then delivered. A crash or retry can never lose an email or send one twice.
 */
export interface OutboxEntry {
  key: string; // = email.idempotencyKey
  campaignId: string;
  inviteId: string;
  email: EmailMessage;
  status: OutboxStatus;
  attempts: number;
  lastError: string | null;
  createdAt: string;
  sentAt: string | null;
  providerId: string | null;
  /** While SENDING: the claim expires at this time so a crashed sender's emails get picked up again. */
  claimedUntil?: string | null;
  /**
   * Why a FAILED email was not delivered:
   * SUPPRESSED = creator opted out before it went out (never retried) · BLOCKED = EMAIL_ALLOWLIST ·
   * PERMANENT = provider rejected it (e.g. invalid address) · RETRIES_EXHAUSTED = temporary errors kept failing.
   */
  failureKind?: "SUPPRESSED" | "BLOCKED" | "PERMANENT" | "RETRIES_EXHAUSTED" | null;
}

export class ConflictError extends Error {
  constructor(message = "Record was changed by another request") {
    super(message);
    this.name = "ConflictError";
  }
}

export interface Repository {
  findCampaignByStartKey(key: string): Promise<StoredCampaign | null>;
  /** Atomically stores a campaign, its records and their first outbox entries. */
  createCampaign(c: StoredCampaign, records: InvitationRecord[], outbox: OutboxEntry[]): Promise<void>;
  getCampaign(id: string): Promise<StoredCampaign | null>;
  getLatestCampaign(): Promise<StoredCampaign | null>;
  /** Most recent campaigns first. */
  listCampaigns(limit: number): Promise<StoredCampaign[]>;
  updateCampaign(c: StoredCampaign): Promise<void>;

  listRecords(campaignId: string): Promise<InvitationRecord[]>;
  getRecord(campaignId: string, inviteId: string): Promise<InvitationRecord | null>;
  /** Saves a record if its version still equals expectedVersion (else ConflictError), plus new outbox entries, atomically. */
  saveRecord(record: InvitationRecord, expectedVersion: number, outbox: OutboxEntry[]): Promise<InvitationRecord>;

  listOutbox(filter?: { campaignId?: string; status?: OutboxStatus }): Promise<OutboxEntry[]>;
  /** Adds entries whose key is not already present (used for campaign-level emails such as the summary). */
  addOutbox(entries: OutboxEntry[]): Promise<void>;
  updateOutbox(entry: OutboxEntry): Promise<void>;
  /**
   * Atomically marks up to `limit` ready emails (PENDING, or SENDING with an expired claim) as SENDING
   * and returns them. Two concurrent callers never receive the same email.
   */
  claimOutbox(limit: number, leaseMs: number, now: string): Promise<OutboxEntry[]>;

  /** Cheap connectivity/schema check for /api/health. */
  healthCheck(): Promise<{ ok: boolean; detail: string }>;

  reset(): Promise<void>;
}
