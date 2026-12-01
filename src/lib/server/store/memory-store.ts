import type { InvitationRecord } from "@/lib/domain/types";
import { ConflictError, type OutboxEntry, type OutboxStatus, type Repository, type StoredCampaign } from "./types";

export interface StoreData {
  campaigns: StoredCampaign[];
  records: Record<string, InvitationRecord>; // key: campaignId/inviteId
  outbox: OutboxEntry[];
}

export const emptyData = (): StoreData => ({ campaigns: [], records: {}, outbox: [] });
const rkey = (campaignId: string, inviteId: string) => `${campaignId}/${inviteId}`;
const clone = <T>(v: T): T => structuredClone(v);

/**
 * In-memory repository. Every operation runs through `tx`, which subclasses override
 * to load/persist (see FileRepository). Callers always get copies, never live references.
 */
export class MemoryRepository implements Repository {
  protected data: StoreData = emptyData();

  /** `mutates` tells persistent subclasses whether to write after `fn` runs. */
  protected async tx<T>(fn: (d: StoreData) => T, mutates: boolean): Promise<T> {
    void mutates;
    return fn(this.data);
  }

  findCampaignByStartKey(key: string) {
    return this.tx((d) => clone(d.campaigns.find((c) => c.startKey === key) ?? null), false);
  }

  createCampaign(c: StoredCampaign, records: InvitationRecord[], outbox: OutboxEntry[]) {
    return this.tx((d) => {
      if (d.campaigns.some((x) => x.id === c.id || x.startKey === c.startKey)) throw new ConflictError("Campaign already exists");
      d.campaigns.push(clone(c));
      for (const r of records) d.records[rkey(c.id, r.inviteId)] = clone({ ...r, version: 1 });
      d.outbox.push(...clone(outbox));
    }, true);
  }

  getCampaign(id: string) {
    return this.tx((d) => clone(d.campaigns.find((c) => c.id === id) ?? null), false);
  }

  getLatestCampaign() {
    return this.tx((d) => clone(d.campaigns.at(-1) ?? null), false);
  }

  listCampaigns(limit: number) {
    return this.tx((d) => clone([...d.campaigns].reverse().slice(0, limit)), false);
  }

  updateCampaign(c: StoredCampaign) {
    return this.tx((d) => {
      const i = d.campaigns.findIndex((x) => x.id === c.id);
      if (i === -1) throw new Error(`Unknown campaign ${c.id}`);
      d.campaigns[i] = clone(c);
    }, true);
  }

  listRecords(campaignId: string) {
    return this.tx((d) => {
      const c = d.campaigns.find((x) => x.id === campaignId);
      if (!c) return [];
      return c.inviteIds.map((id) => d.records[rkey(campaignId, id)]).filter(Boolean).map(clone);
    }, false);
  }

  getRecord(campaignId: string, inviteId: string) {
    return this.tx((d) => clone(d.records[rkey(campaignId, inviteId)] ?? null), false);
  }

  saveRecord(record: InvitationRecord, expectedVersion: number, outbox: OutboxEntry[]) {
    return this.tx((d) => {
      const k = rkey(record.campaignId, record.inviteId);
      const cur = d.records[k];
      if (!cur) throw new Error(`Unknown invitation ${k}`);
      if (cur.version !== expectedVersion) throw new ConflictError();
      const saved = { ...clone(record), version: expectedVersion + 1 };
      d.records[k] = saved;
      const existing = new Set(d.outbox.map((o) => o.key));
      d.outbox.push(...clone(outbox.filter((o) => !existing.has(o.key))));
      return clone(saved);
    }, true);
  }

  listOutbox(filter: { campaignId?: string; status?: OutboxStatus } = {}) {
    return this.tx(
      (d) =>
        clone(
          d.outbox.filter(
            (o) => (!filter.campaignId || o.campaignId === filter.campaignId) && (!filter.status || o.status === filter.status),
          ),
        ),
      false,
    );
  }

  addOutbox(entries: OutboxEntry[]) {
    return this.tx((d) => {
      const existing = new Set(d.outbox.map((o) => o.key));
      d.outbox.push(...clone(entries.filter((o) => !existing.has(o.key))));
    }, true);
  }

  updateOutbox(entry: OutboxEntry) {
    return this.tx((d) => {
      const i = d.outbox.findIndex((o) => o.key === entry.key);
      if (i !== -1) d.outbox[i] = clone(entry);
    }, true);
  }

  claimOutbox(limit: number, leaseMs: number, now: string) {
    return this.tx((d) => {
      const t = Date.parse(now);
      const until = new Date(t + leaseMs).toISOString();
      const ready = d.outbox.filter(
        (o) => o.status === "PENDING" || (o.status === "SENDING" && o.claimedUntil != null && Date.parse(o.claimedUntil) < t),
      );
      const claimed = ready.slice(0, limit);
      for (const o of claimed) {
        o.status = "SENDING";
        o.claimedUntil = until;
      }
      return clone(claimed);
    }, true);
  }

  async healthCheck() {
    return { ok: true, detail: "in-memory" };
  }

  reset() {
    return this.tx((d) => {
      Object.assign(d, emptyData());
    }, true);
  }
}
