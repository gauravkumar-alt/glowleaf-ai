/** Phase D: deadlines, duplicate invitations, explanations, edited rows (JSON), repeated / overlapping campaigns. */
import { describe, expect, it } from "vitest";
import { buildWorkbookBytes, sampleSheets, type SheetSpec } from "@/lib/domain/sample-workbook";
import { parseDeadline, validateWorkbookBuffer, type IssueCode } from "@/lib/domain/workbook";
import { SimulatedInterpreter, SimulatedMailer } from "@/lib/server/adapters";
import { CampaignService } from "@/lib/server/service";
import { MemoryRepository } from "@/lib/server/store/memory-store";
import { readWorkbookInput, sheetsFromJson } from "@/lib/server/workbook-input";

const validate = (s: SheetSpec, today?: string) => validateWorkbookBuffer(buildWorkbookBytes(s), { today });
const codes = (issues: { code: IssueCode }[]) => issues.map((i) => i.code);
const withCell = (sheet: "Creators" | "Invitations", r: number, c: number, v: string | number | null): SheetSpec => {
  const s = sampleSheets();
  s[sheet] = s[sheet].map((row) => [...row]);
  s[sheet][r][c] = v;
  return s;
};

describe("posting deadlines", () => {
  it.each([
    ["2027-01-15", "2027-01-15"],
    ["15/01/2027", "2027-01-15"],
    ["15-01-2027", "2027-01-15"],
    ["15.01.27", "2027-01-15"],
    ["01/31/2027", "2027-01-31"], // month-first only when the day can't be the month
    ["15 Jan 2027", "2027-01-15"],
    ["15th January 2027", "2027-01-15"],
    ["Jan 15, 2027", "2027-01-15"],
    [46402, "2027-01-15"], // Excel date
    ["31/02/2027", null], // no such date
    ["tomorrow", null],
    ["ASAP", null],
    ["2027-13-01", null],
  ])("%j → %s", (input, expected) => {
    expect(parseDeadline(input)).toBe(expected);
  });

  it("an unreadable deadline is an error with the cell location", () => {
    const r = validate(withCell("Invitations", 2, 5, "next week sometime"));
    expect(r.valid).toBe(false);
    expect(r.errors[0]).toMatchObject({ code: "INVALID_DATE", sheet: "Invitations", row: 3, column: "Posting Deadline" });
  });

  it("deadlines are stored in one standard form", () => {
    const r = validate(withCell("Invitations", 1, 5, "15 Jan 2027"));
    expect(r.invitations[0].postingDeadline).toBe("2027-01-15");
  });

  it("a past deadline is only a warning (old test files still work)", () => {
    const r = validate(sampleSheets(), "2027-06-01");
    expect(r.valid).toBe(true);
    expect(codes(r.warnings).filter((c) => c === "PAST_DEADLINE")).toHaveLength(12);
    expect(codes(validate(sampleSheets(), "2026-12-01").warnings)).not.toContain("PAST_DEADLINE");
  });
});

describe("duplicate creator invitations and shared emails", () => {
  it("the same creator invited twice to the same campaign is an error naming both rows", () => {
    const s = sampleSheets();
    s.Invitations.push(["INV-013", "CR-001", "Monsoon Glow 2027", "Serum", "1 Reel", "2027-01-15", "m@glowleaf.example.com"]);
    const r = validate(s);
    expect(r.valid).toBe(false);
    expect(r.errors.find((e) => e.code === "DUPLICATE_CREATOR_INVITE")!.message).toMatch(/CR-001 is already invited to "Monsoon Glow 2027" on row 2/);
  });

  it("the same creator in two different campaigns of one workbook is allowed", () => {
    const s = sampleSheets();
    s.Invitations.push(["INV-013", "CR-001", "Winter Glow 2027", "Serum", "1 Reel", "2027-01-15", "brand.manager@glowleaf.example.com"]);
    expect(validate(s).valid).toBe(true);
  });

  it("two creators sharing one email is a warning, not an error", () => {
    const r = validate(withCell("Creators", 2, 2, "aanya.mehra@example.com"));
    expect(r.valid).toBe(true);
    expect(r.warnings.find((w) => w.code === "SHARED_CREATOR_EMAIL")).toMatchObject({ row: 3, column: "Email" });
  });

  it("extra, unknown columns are ignored", () => {
    const s = sampleSheets();
    s.Creators = s.Creators.map((row, i) => [...row, i === 0 ? "Instagram Handle" : "@someone"]);
    expect(validate(s).valid).toBe(true);
  });
});

describe("every problem explains why and how to fix", () => {
  const broken: SheetSpec[] = [
    withCell("Creators", 1, 2, ""), // missing email
    withCell("Creators", 1, 2, "nope"), // invalid email
    withCell("Creators", 1, 4, "abc"), // invalid fee
    withCell("Creators", 1, 5, 100), // max below standard
    withCell("Creators", 2, 0, "CR-001"), // duplicate creator id
    withCell("Invitations", 2, 0, "INV-001"), // duplicate invite id
    withCell("Invitations", 1, 1, "CR-999"), // unknown creator
    withCell("Invitations", 1, 0, "INV 1]"), // invalid id
    withCell("Invitations", 1, 6, ""), // missing manager email
    withCell("Invitations", 1, 5, "soon"), // invalid date
    { Creators: sampleSheets().Creators }, // missing sheet
    { Creators: sampleSheets().Creators.map((r) => r.slice(0, 5)), Invitations: sampleSheets().Invitations }, // missing column
  ];
  it("for each kind of error", () => {
    const seen = new Set<string>();
    for (const s of broken) {
      for (const e of validate(s).errors) {
        seen.add(e.code);
        expect(e.why, `${e.code} why`).toBeTruthy();
        expect(e.fix, `${e.code} fix`).toBeTruthy();
        expect(e.message).toBeTruthy();
      }
    }
    expect(seen.size).toBeGreaterThanOrEqual(11);
  });

  it("file-level errors explain too", () => {
    const r = validateWorkbookBuffer(new TextEncoder().encode("not excel"));
    expect(r.errors[0]).toMatchObject({ code: "UNREADABLE_FILE", why: expect.any(String), fix: expect.stringContaining(".xlsx") });
  });
});

describe("preview for highlighting", () => {
  it("is returned for invalid workbooks too, with Excel-formatted text", () => {
    const r = validate(withCell("Invitations", 1, 5, 46402));
    expect(r.preview?.Invitations?.headers[0]).toBe("Invite ID");
    expect(r.preview?.Invitations?.rows[0]).toMatchObject({ rowNumber: 2 });
    const bad = validate(withCell("Creators", 1, 2, ""));
    expect(bad.valid).toBe(false);
    expect(bad.preview?.Creators?.rows).toHaveLength(12);
  });
});

describe("edited rows sent as JSON", () => {
  it("sheetsFromJson accepts tables of text/number cells and rejects anything else", () => {
    expect(sheetsFromJson(sampleSheets())).not.toBeNull();
    expect(sheetsFromJson(null)).toBeNull();
    expect(sheetsFromJson({ Creators: "x" })).toBeNull();
    expect(sheetsFromJson({ Creators: [[{ a: 1 }]] })).toBeNull();
    expect(sheetsFromJson({ Creators: [["x".repeat(3000)]] })).toBeNull();
    expect(sheetsFromJson({})).toBeNull();
  });

  it("readWorkbookInput handles JSON, multipart, raw bytes, and bad requests", async () => {
    const json = await readWorkbookInput(new Request("http://x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sheets: sampleSheets() }) }));
    expect("data" in json && validateWorkbookBuffer(json.data).valid).toBe(true);

    const form = new FormData();
    form.append("file", new Blob([buildWorkbookBytes(sampleSheets()) as BlobPart]), "w.xlsx");
    const multi = await readWorkbookInput(new Request("http://x", { method: "POST", body: form }));
    expect("data" in multi).toBe(true);

    const raw = await readWorkbookInput(new Request("http://x", { method: "POST", body: buildWorkbookBytes(sampleSheets()) as BodyInit }));
    expect("data" in raw).toBe(true);

    const empty = await readWorkbookInput(new Request("http://x", { method: "POST", body: new Uint8Array() }));
    expect(empty).toMatchObject({ error: { code: "NO_FILE" } });
    const badJson = await readWorkbookInput(new Request("http://x", { method: "POST", headers: { "content-type": "application/json" }, body: "{oops" }));
    expect(badJson).toMatchObject({ error: { code: "BAD_REQUEST" } });
    const noFile = await readWorkbookInput(new Request("http://x", { method: "POST", body: new FormData() }));
    expect(noFile).toMatchObject({ error: { code: "NO_FILE" } });
  });
});

describe("repeated uploads and overlapping campaigns", () => {
  const svc = () =>
    new CampaignService(new MemoryRepository(), new SimulatedMailer(), new SimulatedInterpreter(), {
      brandEmail: "b@glowleaf.example.com",
      followUpWaitMs: 1,
      allowInjectedInterpretation: true,
      now: () => "2026-12-01T09:00:00.000Z",
    });

  it("warns when the same list of invitations was already started", async () => {
    const s = svc();
    const first = await s.startCampaign(buildWorkbookBytes(sampleSheets()), "click-1");
    const v = await s.validateWorkbook(buildWorkbookBytes(sampleSheets()));
    expect(v.valid).toBe(true);
    const w = v.warnings.find((x) => x.code === "ALREADY_STARTED")!;
    expect(w.message).toContain(first.ok ? first.campaign.id : "");
    expect(w.why).toMatch(/second time/);
  });

  it("warns when creators already have open invitations in another active campaign", async () => {
    const s = svc();
    await s.startCampaign(buildWorkbookBytes(sampleSheets()), "A");
    const other = sampleSheets();
    other.Invitations = other.Invitations.map((r, i) => (i === 0 ? r : [...r.slice(0, 2), "Winter Glow 2027", ...r.slice(3)]));
    const v = await s.validateWorkbook(buildWorkbookBytes(other));
    expect(v.warnings.find((x) => x.code === "OPEN_ELSEWHERE")!.message).toMatch(/12 creator invitation\(s\) are still open/);
  });

  it("without an idempotency key, the same data (file or edited JSON) never starts twice", async () => {
    const s = svc();
    const a = await s.startCampaign(buildWorkbookBytes(sampleSheets()));
    const json = await readWorkbookInput(new Request("http://x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sheets: sampleSheets() }) }));
    const b = await s.startCampaign((json as { data: Uint8Array }).data);
    expect(a.ok && b.ok && a.campaign.id === b.campaign.id && !b.created).toBe(true);
  });

  it("an invalid deadline blocks the start and sends nothing", async () => {
    const mailer = new SimulatedMailer();
    const s = new CampaignService(new MemoryRepository(), mailer, new SimulatedInterpreter(), { brandEmail: "b@x.com", followUpWaitMs: 1, allowInjectedInterpretation: true });
    const res = await s.startCampaign(buildWorkbookBytes(withCell("Invitations", 1, 5, "whenever")));
    expect(res.ok).toBe(false);
    expect(await s.getCampaignView()).toBeNull();
  });
});
