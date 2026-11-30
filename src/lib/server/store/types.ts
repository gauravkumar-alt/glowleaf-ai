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
}

export type OutboxStatus = "PENDING" | "SENT" | "FAILED";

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
  updateCampaign(c: StoredCampaign): Promise<void>;

  listRecords(campaignId: string): Promise<InvitationRecord[]>;
  getRecord(campaignId: string, inviteId: string): Promise<InvitationRecord | null>;
  /** Saves a record if its version still equals expectedVersion (else ConflictError), plus new outbox entries, atomically. */
  saveRecord(record: InvitationRecord, expectedVersion: number, outbox: OutboxEntry[]): Promise<InvitationRecord>;

  listOutbox(filter?: { campaignId?: string; status?: OutboxStatus }): Promise<OutboxEntry[]>;
  /** Adds entries whose key is not already present (used for campaign-level emails such as the summary). */
  addOutbox(entries: OutboxEntry[]): Promise<void>;
  updateOutbox(entry: OutboxEntry): Promise<void>;

  reset(): Promise<void>;
}
