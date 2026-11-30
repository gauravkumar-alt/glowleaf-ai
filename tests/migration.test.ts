/**
 * Runs the real Supabase migration on an in-process Postgres (PGlite) and exercises the
 * SQL functions directly, so schema mistakes are caught before anyone pastes it into Supabase.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

const SQL = readFileSync(path.join(process.cwd(), "supabase/migrations/0001_glowleaf_init.sql"), "utf8");
let db: PGlite;

const campaign = (id: string, startKey = `key-${id}`) => ({
  id,
  name: "Monsoon Glow 2027",
  createdAt: "2027-01-01T09:00:00.000Z",
  startKey,
  inviteIds: ["INV-001", "INV-002"],
  managerEmails: ["m@glowleaf.example.com"],
  status: "ACTIVE",
  completedAt: null,
  summarySentAt: null,
});
const record = (campaignId: string, inviteId: string, extra: Record<string, unknown> = {}) => ({
  inviteId,
  campaignId,
  status: "PENDING",
  updatedAt: "2027-01-01T09:00:00.000Z",
  version: 0,
  ...extra,
});
const outbox = (campaignId: string, inviteId: string, key: string) => ({
  key,
  campaignId,
  inviteId,
  status: "PENDING",
  createdAt: "2027-01-01T09:00:00.000Z",
  attempts: 0,
  email: { subject: `[${inviteId}] Glowleaf Creator Collaboration` },
});

const j = (v: unknown) => JSON.stringify(v);

async function createCampaign(id: string, startKey?: string) {
  await db.query("select glowleaf_create_campaign($1::jsonb, $2::jsonb, $3::jsonb)", [
    j(campaign(id, startKey)),
    j([record(id, "INV-001"), record(id, "INV-002")]),
    j([outbox(id, "INV-001", `${id}:INV-001:1`), outbox(id, "INV-002", `${id}:INV-002:1`)]),
  ]);
}

async function errorCode(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
    return undefined;
  } catch (e) {
    return (e as { code?: string }).code;
  }
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec(SQL);
  await db.exec(SQL); // running the migration twice must be harmless
}, 30_000);

describe("schema", () => {
  it("creates the three tables with row level security enabled", async () => {
    const res = await db.query<{ relname: string; relrowsecurity: boolean }>(
      "select relname, relrowsecurity from pg_class where relname like 'glowleaf_%' and relkind = 'r' order by relname",
    );
    expect(res.rows).toEqual([
      { relname: "glowleaf_campaigns", relrowsecurity: true },
      { relname: "glowleaf_invitations", relrowsecurity: true },
      { relname: "glowleaf_outbox", relrowsecurity: true },
    ]);
  });

  it("rejects invalid statuses at the database level", async () => {
    await createCampaign("C-STATUS");
    expect(await errorCode(db.query("update glowleaf_invitations set status = 'MAYBE' where campaign_id = 'C-STATUS'"))).toBe("23514");
  });
});

describe("glowleaf_create_campaign", () => {
  it("inserts campaign, records (version 1) and outbox atomically", async () => {
    await createCampaign("C-1");
    const recs = await db.query<{ invite_id: string; version: number; v: number }>(
      "select invite_id, version, (data->>'version')::int as v from glowleaf_invitations where campaign_id = 'C-1' order by invite_id",
    );
    expect(recs.rows).toEqual([
      { invite_id: "INV-001", version: 1, v: 1 },
      { invite_id: "INV-002", version: 1, v: 1 },
    ]);
    const ob = await db.query<{ key: string }>("select key from glowleaf_outbox where campaign_id = 'C-1' order by seq");
    expect(ob.rows.map((r) => r.key)).toEqual(["C-1:INV-001:1", "C-1:INV-002:1"]);
  });

  it("rejects a duplicate start key and leaves nothing half-written", async () => {
    await createCampaign("C-2", "shared-key");
    expect(await errorCode(createCampaign("C-3", "shared-key"))).toBe("23505");
    const n = await db.query<{ n: number }>("select count(*)::int as n from glowleaf_invitations where campaign_id = 'C-3'");
    expect(n.rows[0].n).toBe(0);
  });
});

describe("glowleaf_save_record", () => {
  const save = (rec: object, expected: number, ob: object[] = []) =>
    db.query<{ r: { version: number; status: string } }>("select glowleaf_save_record($1::jsonb, $2, $3::jsonb) as r", [j(rec), expected, j(ob)]);

  it("saves when the version matches, bumps the version, and adds new emails", async () => {
    await createCampaign("C-SAVE");
    const res = await save(record("C-SAVE", "INV-001", { status: "CONFIRMED" }), 1, [outbox("C-SAVE", "INV-001", "C-SAVE:INV-001:2")]);
    expect(res.rows[0].r).toMatchObject({ version: 2, status: "CONFIRMED" });
    const row = await db.query<{ status: string; version: number }>("select status, version from glowleaf_invitations where campaign_id='C-SAVE' and invite_id='INV-001'");
    expect(row.rows[0]).toEqual({ status: "CONFIRMED", version: 2 });
    const ob = await db.query<{ n: number }>("select count(*)::int as n from glowleaf_outbox where campaign_id='C-SAVE'");
    expect(ob.rows[0].n).toBe(3);
  });

  it("rejects a stale version with GL409 and writes nothing", async () => {
    await createCampaign("C-STALE");
    await save(record("C-STALE", "INV-001", { status: "NEGOTIATING" }), 1);
    expect(await errorCode(save(record("C-STALE", "INV-001", { status: "CONFIRMED" }), 1, [outbox("C-STALE", "INV-001", "C-STALE:x")]))).toBe("GL409");
    const row = await db.query<{ status: string }>("select status from glowleaf_invitations where campaign_id='C-STALE' and invite_id='INV-001'");
    expect(row.rows[0].status).toBe("NEGOTIATING");
    const ob = await db.query<{ n: number }>("select count(*)::int as n from glowleaf_outbox where key='C-STALE:x'");
    expect(ob.rows[0].n).toBe(0);
  });

  it("rejects an unknown invitation with GL404", async () => {
    expect(await errorCode(save(record("C-1", "INV-999"), 1))).toBe("GL404");
  });

  it("never stores the same email twice (outbox key is unique)", async () => {
    await createCampaign("C-DUP");
    await save(record("C-DUP", "INV-001"), 1, [outbox("C-DUP", "INV-001", "C-DUP:INV-001:1")]); // same key as initial email
    const ob = await db.query<{ n: number }>("select count(*)::int as n from glowleaf_outbox where key='C-DUP:INV-001:1'");
    expect(ob.rows[0].n).toBe(1);
  });
});

describe("glowleaf_claim_outbox", () => {
  const claim = (limit: number, now: string, lease = 120) =>
    db.query<{ k: string }>("select d->>'key' as k from glowleaf_claim_outbox($1, $2, $3::timestamptz) as d", [limit, lease, now]);

  it("claims in creation order, never hands the same email out twice, and recovers expired claims", async () => {
    await db.exec("delete from glowleaf_campaigns"); // cascades: clean slate for this test
    await createCampaign("C-CLAIM");
    const t0 = "2027-01-01T10:00:00Z";

    const first = await claim(1, t0);
    expect(first.rows.map((r) => r.k)).toEqual(["C-CLAIM:INV-001:1"]);
    const second = await claim(10, t0);
    expect(second.rows.map((r) => r.k)).toEqual(["C-CLAIM:INV-002:1"]);
    expect((await claim(10, t0)).rows).toEqual([]); // everything is claimed

    // mark one as sent; let the other's claim expire (sender crashed)
    await db.query("update glowleaf_outbox set status='SENT' where key='C-CLAIM:INV-001:1'");
    const later = "2027-01-01T10:05:00Z";
    expect((await claim(10, later)).rows.map((r) => r.k)).toEqual(["C-CLAIM:INV-002:1"]);

    const row = await db.query<{ status: string; s: string; cu: string }>(
      "select status, data->>'status' as s, data->>'claimedUntil' as cu from glowleaf_outbox where key='C-CLAIM:INV-002:1'",
    );
    expect(row.rows[0].status).toBe("SENDING");
    expect(row.rows[0].s).toBe("SENDING");
    expect(Date.parse(row.rows[0].cu)).toBe(Date.parse(later) + 120_000);
  });
});
