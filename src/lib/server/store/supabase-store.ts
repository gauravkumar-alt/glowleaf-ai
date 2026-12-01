/**
 * Supabase (Postgres) repository. Server-side only: uses the secret / service-role key.
 * Schema and atomic functions: supabase/migrations/0001_glowleaf_init.sql
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { InvitationRecord } from "@/lib/domain/types";
import { ConflictError, type OutboxEntry, type OutboxStatus, type Repository, type StoredCampaign } from "./types";

const T = {
  campaigns: "glowleaf_campaigns",
  invitations: "glowleaf_invitations",
  outbox: "glowleaf_outbox",
} as const;

export class StorageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StorageError";
  }
}

type PgError = { code?: string; message: string; details?: string | null; hint?: string | null } | null;

function check(error: PgError, what: string): void {
  if (!error) return;
  if (error.code === "23505" || error.code === "GL409") throw new ConflictError(error.message);
  if (error.code === "42P01" || error.code === "PGRST205" || error.code === "PGRST202") {
    throw new StorageError(
      `Supabase is missing the Glowleaf tables/functions (${what}). Run supabase/migrations/0001_glowleaf_init.sql in the SQL Editor. [${error.code}: ${error.message}]`,
    );
  }
  throw new StorageError(`Supabase ${what} failed: ${error.message}`);
}

export class SupabaseRepository implements Repository {
  private readonly db: SupabaseClient;

  constructor(url: string, secretKey: string, client?: SupabaseClient) {
    this.db =
      client ??
      createClient(url, secretKey, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        global: { headers: { "x-application-name": "glowleaf-ai" } },
      });
  }

  // ---------------------------------------------------------------- campaigns

  async findCampaignByStartKey(key: string) {
    const { data, error } = await this.db.from(T.campaigns).select("data").eq("start_key", key).maybeSingle();
    check(error, "find campaign");
    return (data?.data as StoredCampaign | undefined) ?? null;
  }

  async createCampaign(c: StoredCampaign, records: InvitationRecord[], outbox: OutboxEntry[]) {
    const { error } = await this.db.rpc("glowleaf_create_campaign", { p_campaign: c, p_records: records, p_outbox: outbox });
    check(error, "create campaign");
  }

  async getCampaign(id: string) {
    const { data, error } = await this.db.from(T.campaigns).select("data").eq("id", id).maybeSingle();
    check(error, "get campaign");
    return (data?.data as StoredCampaign | undefined) ?? null;
  }

  async getLatestCampaign() {
    const { data, error } = await this.db.from(T.campaigns).select("data").order("seq", { ascending: false }).limit(1).maybeSingle();
    check(error, "get latest campaign");
    return (data?.data as StoredCampaign | undefined) ?? null;
  }

  async listCampaigns(limit: number) {
    const { data, error } = await this.db.from(T.campaigns).select("data").order("seq", { ascending: false }).limit(limit);
    check(error, "list campaigns");
    return (data ?? []).map((r) => r.data as StoredCampaign);
  }

  async updateCampaign(c: StoredCampaign) {
    const { data, error } = await this.db.from(T.campaigns).update({ data: c, status: c.status, name: c.name }).eq("id", c.id).select("id");
    check(error, "update campaign");
    if (!data?.length) throw new StorageError(`Unknown campaign ${c.id}`);
  }

  // ---------------------------------------------------------------- invitations

  async listRecords(campaignId: string) {
    const campaign = await this.getCampaign(campaignId);
    if (!campaign) return [];
    const { data, error } = await this.db.from(T.invitations).select("data").eq("campaign_id", campaignId);
    check(error, "list invitations");
    const order = new Map(campaign.inviteIds.map((id, i) => [id, i]));
    return (data ?? [])
      .map((row) => row.data as InvitationRecord)
      .sort((a, b) => (order.get(a.inviteId) ?? 1e9) - (order.get(b.inviteId) ?? 1e9));
  }

  async getRecord(campaignId: string, inviteId: string) {
    const { data, error } = await this.db.from(T.invitations).select("data").eq("campaign_id", campaignId).eq("invite_id", inviteId).maybeSingle();
    check(error, "get invitation");
    return (data?.data as InvitationRecord | undefined) ?? null;
  }

  async saveRecord(record: InvitationRecord, expectedVersion: number, outbox: OutboxEntry[]) {
    const { data, error } = await this.db.rpc("glowleaf_save_record", {
      p_record: record,
      p_expected_version: expectedVersion,
      p_outbox: outbox,
    });
    if (error?.code === "GL404") throw new StorageError(error.message);
    check(error, "save invitation");
    return data as InvitationRecord;
  }

  // ---------------------------------------------------------------- outbox

  async listOutbox(filter: { campaignId?: string; status?: OutboxStatus } = {}) {
    let q = this.db.from(T.outbox).select("data").order("seq", { ascending: true });
    if (filter.campaignId) q = q.eq("campaign_id", filter.campaignId);
    if (filter.status) q = q.eq("status", filter.status);
    const { data, error } = await q;
    check(error, "list outbox");
    return (data ?? []).map((r) => r.data as OutboxEntry);
  }

  async addOutbox(entries: OutboxEntry[]) {
    if (!entries.length) return;
    const rows = entries.map((o) => ({
      key: o.key,
      campaign_id: o.campaignId,
      invite_id: o.inviteId,
      status: o.status,
      created_at: o.createdAt,
      data: o,
    }));
    const { error } = await this.db.from(T.outbox).upsert(rows, { onConflict: "key", ignoreDuplicates: true });
    check(error, "add outbox");
  }

  async updateOutbox(entry: OutboxEntry) {
    const { error } = await this.db
      .from(T.outbox)
      .update({ status: entry.status, claimed_until: entry.claimedUntil ?? null, data: entry })
      .eq("key", entry.key);
    check(error, "update outbox");
  }

  async claimOutbox(limit: number, leaseMs: number, now: string) {
    const { data, error } = await this.db.rpc("glowleaf_claim_outbox", {
      p_limit: limit,
      p_lease_seconds: Math.ceil(leaseMs / 1000),
      p_now: now,
    });
    check(error, "claim outbox");
    return ((data ?? []) as OutboxEntry[]).map((o) => ({ ...o, status: "SENDING" as const }));
  }

  // ---------------------------------------------------------------- misc

  async healthCheck() {
    try {
      const { error } = await this.db.from(T.campaigns).select("id", { head: true, count: "exact" }).limit(1);
      check(error, "health check");
      // Same argument list as real use (claimOutbox), so the check matches the function PostgREST resolves.
      const { error: fnError } = await this.db.rpc("glowleaf_claim_outbox", { p_limit: 0, p_lease_seconds: 1, p_now: new Date().toISOString() });
      check(fnError, "health check (functions)");
      return { ok: true, detail: "Supabase connected, schema present" };
    } catch (e) {
      return { ok: false, detail: e instanceof Error ? e.message : String(e) };
    }
  }

  async reset() {
    // Cascades to invitations and outbox.
    const { error } = await this.db.from(T.campaigns).delete().neq("id", "");
    check(error, "reset");
  }
}
