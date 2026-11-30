/**
 * One behaviour contract, run against every storage implementation.
 * Supabase runs only when SUPABASE_TEST_URL and SUPABASE_TEST_SECRET_KEY point at a
 * SEPARATE, EMPTY test project (`npm run test:supabase`) — it creates and deletes data.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createRecord, step } from "@/lib/domain/engine";
import type { InvitationRecord } from "@/lib/domain/types";
import { FileRepository } from "@/lib/server/store/file-store";
import { MemoryRepository } from "@/lib/server/store/memory-store";
import { SupabaseRepository } from "@/lib/server/store/supabase-store";
import { ConflictError, type OutboxEntry, type Repository, type StoredCampaign } from "@/lib/server/store/types";

const NOW = "2027-01-01T09:00:00.000Z";
const RUN = Date.now().toString(36);

function fixtures(tag: string) {
  const id = `TEST-${RUN}-${tag}`;
  const campaign: StoredCampaign = {
    id,
    name: "Contract Test",
    createdAt: NOW,
    startKey: `start-${id}`,
    inviteIds: ["INV-002", "INV-001"], // deliberately not alphabetical: order must follow the workbook
    managerEmails: ["m@glowleaf.example.com"],
    status: "ACTIVE",
    completedAt: null,
    summarySentAt: null,
  };
  const recs: InvitationRecord[] = [];
  const outbox: OutboxEntry[] = [];
  for (const inviteId of campaign.inviteIds) {
    const creator = { creatorId: `CR-${inviteId}`, name: "Test Creator", email: `${inviteId.toLowerCase()}@example.com`, niche: "Skincare", standardFee: 10000, maxFee: 12000 };
    const inv = { inviteId, creatorId: creator.creatorId, campaign: "Contract Test", product: "Serum", deliverables: "1 Reel", postingDeadline: "2027-01-15", managerEmail: "m@glowleaf.example.com" };
    const res = step(createRecord(id, creator, inv, NOW), { type: "START" }, { now: NOW, brandEmail: "b@glowleaf.example.com" });
    recs.push(res.record);
    for (const e of res.emails) {
      outbox.push({ key: e.idempotencyKey!, campaignId: id, inviteId, email: e, status: "PENDING", attempts: 0, lastError: null, createdAt: NOW, sentAt: null, providerId: null });
    }
  }
  return { id, campaign, recs, outbox };
}

function contract(name: string, make: () => Promise<Repository>, opts: { sharedDatabase?: boolean } = {}) {
  describe(`${name} repository`, () => {
    let repo: Repository;
    beforeEach(async () => {
      repo = await make();
    });

    it("creates a campaign atomically and reads it back", async () => {
      const f = fixtures("create");
      await repo.createCampaign(f.campaign, f.recs, f.outbox);
      expect(await repo.getCampaign(f.id)).toEqual(f.campaign);
      expect(await repo.findCampaignByStartKey(f.campaign.startKey)).toEqual(f.campaign);
      expect((await repo.getLatestCampaign())?.id).toBe(f.id);
      const recs = await repo.listRecords(f.id);
      expect(recs.map((r) => r.inviteId)).toEqual(["INV-002", "INV-001"]);
      expect(recs.every((r) => r.version === 1)).toBe(true);
      expect((await repo.getRecord(f.id, "INV-001"))?.creator.email).toBe("inv-001@example.com");
      expect(await repo.getRecord(f.id, "INV-404")).toBeNull();
      expect((await repo.listOutbox({ campaignId: f.id })).map((o) => o.key)).toEqual(f.outbox.map((o) => o.key));
    });

    it("refuses a second campaign with the same start key", async () => {
      const f = fixtures("dupe");
      await repo.createCampaign(f.campaign, f.recs, f.outbox);
      const again = { ...f.campaign, id: `${f.id}-b` };
      await expect(repo.createCampaign(again, [], [])).rejects.toBeInstanceOf(ConflictError);
    });

    it("saves with a version check and adds only new emails", async () => {
      const f = fixtures("save");
      await repo.createCampaign(f.campaign, f.recs, f.outbox);
      const r = (await repo.getRecord(f.id, "INV-001"))!;
      const changed = { ...r, status: "NEGOTIATING" as const, lastActivity: "changed" };
      const extra: OutboxEntry = { ...f.outbox[1], key: `${f.id}:INV-001:extra` };
      const saved = await repo.saveRecord(changed, r.version, [extra, f.outbox[1]]); // f.outbox[1] already exists
      expect(saved.version).toBe(r.version + 1);
      expect((await repo.getRecord(f.id, "INV-001"))?.status).toBe("NEGOTIATING");
      await expect(repo.saveRecord(changed, r.version, [])).rejects.toBeInstanceOf(ConflictError); // stale
      const keys = (await repo.listOutbox({ campaignId: f.id })).map((o) => o.key);
      expect(keys).toHaveLength(3);
      expect(new Set(keys).size).toBe(3);
    });

    it("claims each ready email exactly once and recovers expired claims", async () => {
      const f = fixtures("claim");
      await repo.createCampaign(f.campaign, f.recs, f.outbox);
      const mine = (es: OutboxEntry[]) => es.filter((e) => e.campaignId === f.id);
      const t = Date.parse("2027-06-01T10:00:00Z");
      const iso = (ms: number) => new Date(ms).toISOString();

      const a = mine(await repo.claimOutbox(50, 60_000, iso(t)));
      const b = mine(await repo.claimOutbox(50, 60_000, iso(t)));
      expect(a.map((o) => o.key).sort()).toEqual(f.outbox.map((o) => o.key).sort());
      expect(b).toEqual([]);
      expect(a.every((o) => o.status === "SENDING")).toBe(true);

      await repo.updateOutbox({ ...a[0], status: "SENT", sentAt: iso(t), claimedUntil: null });
      const c = mine(await repo.claimOutbox(50, 60_000, iso(t + 61_000))); // lease expired
      expect(c.map((o) => o.key)).toEqual([a[1].key]);
      expect((await repo.listOutbox({ campaignId: f.id, status: "SENT" })).map((o) => o.key)).toEqual([a[0].key]);
    });

    it("updates a campaign", async () => {
      const f = fixtures("update");
      await repo.createCampaign(f.campaign, f.recs, f.outbox);
      await repo.updateCampaign({ ...f.campaign, status: "COMPLETED", completedAt: NOW });
      expect((await repo.getCampaign(f.id))?.status).toBe("COMPLETED");
    });

    it("reports healthy", async () => {
      expect((await repo.healthCheck()).ok).toBe(true);
    });

    if (!opts.sharedDatabase) {
      it("reset removes everything", async () => {
        const f = fixtures("reset");
        await repo.createCampaign(f.campaign, f.recs, f.outbox);
        await repo.reset();
        expect(await repo.getLatestCampaign()).toBeNull();
        expect(await repo.listOutbox()).toEqual([]);
      });
    }
  });
}

contract("memory", async () => new MemoryRepository());

const dirs: string[] = [];
contract("local file", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "glowleaf-contract-"));
  dirs.push(dir);
  return new FileRepository(path.join(dir, "store.json"));
});
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const SB_URL = process.env.SUPABASE_TEST_URL;
const SB_KEY = process.env.SUPABASE_TEST_SECRET_KEY;
if (SB_URL && SB_KEY) {
  contract("supabase", async () => new SupabaseRepository(SB_URL, SB_KEY), { sharedDatabase: true });
  afterAll(async () => {
    // Remove only this run's test campaigns (cascades to invitations and outbox).
    await createClient(SB_URL, SB_KEY, { auth: { persistSession: false } }).from("glowleaf_campaigns").delete().like("id", `TEST-${RUN}-%`);
  });
} else {
  describe.skip("supabase repository (set SUPABASE_TEST_URL and SUPABASE_TEST_SECRET_KEY to run)", () => {
    it("skipped", () => {});
  });
}
