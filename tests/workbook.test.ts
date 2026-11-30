import { describe, expect, it } from "vitest";
import { parseFee, validateWorkbookBuffer, type IssueCode } from "@/lib/domain/workbook";
import {
  buildWorkbookBytes,
  sampleCreatorRows,
  sampleInvitationRows,
  sampleSheets,
  type Row,
  type SheetSpec,
} from "@/lib/domain/sample-workbook";

const validate = (sheets: SheetSpec) => validateWorkbookBuffer(buildWorkbookBytes(sheets));
const codes = (r: ReturnType<typeof validate>) => r.errors.map((e) => e.code);

/** Returns sample sheets with one cell changed. rowIdx 1 = first data row (Excel row 2). */
function withCell(sheet: "Creators" | "Invitations", rowIdx: number, colIdx: number, value: Row[number]): SheetSpec {
  const s = sampleSheets();
  s[sheet] = s[sheet].map((r) => [...r]);
  s[sheet][rowIdx][colIdx] = value;
  return s;
}

function expectSingleError(r: ReturnType<typeof validate>, code: IssueCode) {
  expect(r.valid).toBe(false);
  expect(codes(r)).toContain(code);
  expect(r.creators).toHaveLength(0);
  expect(r.invitations).toHaveLength(0);
}

describe("valid workbook", () => {
  it("accepts the sample workbook and returns parsed data", () => {
    const r = validate(sampleSheets());
    expect(r.errors).toEqual([]);
    expect(r.valid).toBe(true);
    expect(r.creators).toHaveLength(12);
    expect(r.invitations).toHaveLength(12);
    expect(r.creators[0]).toMatchObject({ creatorId: "CR-001", standardFee: 12000, maxFee: 15000 });
    expect(r.invitations[0]).toMatchObject({ inviteId: "INV-001", creatorId: "CR-001", postingDeadline: "2027-01-15" });
  });

  it("tolerates header case, spacing and underscores, and sheet-name case", () => {
    const c = sampleCreatorRows();
    c[0] = ["creator_id", "CREATOR NAME", " email ", "niche", "Standard Fee (₹)", "maximum-approved-fee"];
    const r = validate({ creators: c, INVITATIONS: sampleInvitationRows() });
    expect(r.errors).toEqual([]);
    expect(r.valid).toBe(true);
  });

  it("parses fees written as text with ₹ and commas", () => {
    const r = validate(withCell("Creators", 1, 4, "₹12,000"));
    expect(r.valid).toBe(true);
    expect(r.creators[0].standardFee).toBe(12000);
  });

  it("ignores fully blank rows and reports real Excel row numbers", () => {
    const s = sampleSheets();
    s.Creators.splice(2, 0, [null, null, null, null, null, null]); // blank Excel row 3
    s.Creators[3][2] = ""; // CR-002 now on Excel row 4, email blanked
    const r = validate(s);
    expect(r.valid).toBe(false);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toMatchObject({ code: "MISSING_VALUE", row: 4, column: "Email" });
  });
});

describe("required test cases", () => {
  // 12. Missing creator ID
  it("12a. rejects a creator row with no Creator ID", () => {
    const r = validate(withCell("Creators", 1, 0, ""));
    expectSingleError(r, "MISSING_VALUE");
    expect(r.errors.some((e) => e.column === "Creator ID" && e.sheet === "Creators" && e.row === 2)).toBe(true);
  });

  it("12b. rejects an invitation that references a creator that does not exist", () => {
    const r = validate(withCell("Invitations", 3, 1, "CR-999"));
    expectSingleError(r, "UNKNOWN_CREATOR");
    expect(r.errors[0].message).toContain("CR-999");
  });

  it("12c. rejects an invitation with an empty Creator ID", () => {
    const r = validate(withCell("Invitations", 2, 1, ""));
    expectSingleError(r, "MISSING_VALUE");
    expect(r.errors[0]).toMatchObject({ sheet: "Invitations", column: "Creator ID", row: 3 });
  });

  // 13. Missing manager email
  it("13. rejects an invitation with no Manager Email", () => {
    const r = validate(withCell("Invitations", 4, 6, ""));
    expectSingleError(r, "MISSING_VALUE");
    expect(r.errors[0]).toMatchObject({ sheet: "Invitations", column: "Manager Email", row: 5 });
  });

  // 14. Missing email
  it("14. rejects a creator with no Email", () => {
    const r = validate(withCell("Creators", 2, 2, ""));
    expectSingleError(r, "MISSING_VALUE");
    expect(r.errors[0]).toMatchObject({ sheet: "Creators", column: "Email", row: 3 });
  });

  // 15. Duplicate invitation ID
  it("15. rejects duplicate Invite IDs and names both rows", () => {
    const r = validate(withCell("Invitations", 5, 0, "INV-001"));
    expectSingleError(r, "DUPLICATE_INVITE_ID");
    expect(r.errors[0].message).toMatch(/row 6.*row 2/);
  });

  // 16. Invalid workbook
  it("16a. rejects bytes that are not an Excel file without crashing", () => {
    const r = validateWorkbookBuffer(new TextEncoder().encode("Creator ID,Email\nCR-1,a@b.com"));
    expectSingleError(r, "UNREADABLE_FILE");
  });

  it("16b. rejects a corrupted zip without crashing", () => {
    const bytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const r = validateWorkbookBuffer(bytes);
    expect(r.valid).toBe(false);
    expect(r.errors.length).toBeGreaterThan(0);
  });

  it("16c. rejects an empty buffer", () => {
    expectSingleError(validateWorkbookBuffer(new Uint8Array()), "UNREADABLE_FILE");
  });

  it("16d. rejects a workbook missing the Invitations sheet", () => {
    const r = validate({ Creators: sampleCreatorRows(), Sheet2: [["x"]] });
    expectSingleError(r, "MISSING_SHEET");
    expect(r.errors[0].message).toContain("Invitations");
  });

  it("16e. reports both sheets missing", () => {
    const r = validate({ Sheet1: [["hello"]] });
    expect(r.errors.filter((e) => e.code === "MISSING_SHEET")).toHaveLength(2);
  });

  it("16f. rejects a missing required column", () => {
    const c = sampleCreatorRows().map((row) => row.filter((_, i) => i !== 5)); // drop Maximum Approved Fee
    const r = validate({ Creators: c, Invitations: sampleInvitationRows() });
    expectSingleError(r, "MISSING_COLUMN");
    expect(r.errors[0].column).toBe("Maximum Approved Fee");
  });

  it("16g. rejects sheets with headers but no data", () => {
    const r = validate({ Creators: [sampleCreatorRows()[0]], Invitations: sampleInvitationRows() });
    expectSingleError(r, "EMPTY_SHEET");
  });

  // 17. Maximum fee lower than standard fee
  it("17. rejects a maximum fee lower than the standard fee", () => {
    const r = validate(withCell("Creators", 1, 5, 9000)); // std 12000
    expectSingleError(r, "MAX_BELOW_STANDARD");
    expect(r.errors[0]).toMatchObject({ row: 2, column: "Maximum Approved Fee" });
  });
});

describe("other validation rules", () => {
  it("accepts maximum fee equal to standard fee", () => {
    expect(validate(withCell("Creators", 1, 5, 12000)).valid).toBe(true);
  });

  it("rejects duplicate Creator IDs", () => {
    expectSingleError(validate(withCell("Creators", 2, 0, "CR-001")), "DUPLICATE_CREATOR_ID");
  });

  it.each([["abc"], [-500], [0], ["12k"]])("rejects invalid standard fee %s", (fee) => {
    expectSingleError(validate(withCell("Creators", 1, 4, fee)), "INVALID_FEE");
  });

  it("rejects a malformed creator email", () => {
    expectSingleError(validate(withCell("Creators", 1, 2, "aanya-at-example")), "INVALID_EMAIL");
  });

  it("rejects a malformed manager email", () => {
    expectSingleError(validate(withCell("Invitations", 1, 6, "manager@")), "INVALID_EMAIL");
  });

  it("rejects Invite IDs with characters that would break email subjects", () => {
    expectSingleError(validate(withCell("Invitations", 1, 0, "INV 001]")), "INVALID_ID");
  });

  it("rejects empty campaign fields", () => {
    for (const col of [2, 3, 4, 5]) {
      const r = validate(withCell("Invitations", 1, col, ""));
      expectSingleError(r, "MISSING_VALUE");
    }
  });

  it("converts an Excel date cell for Posting Deadline to YYYY-MM-DD", () => {
    const r = validate(withCell("Invitations", 1, 5, 46402)); // Excel serial for 2027-01-15
    expect(r.valid).toBe(true);
    expect(r.invitations[0].postingDeadline).toBe("2027-01-15");
  });

  it("collects every error at once instead of stopping at the first", () => {
    const s = withCell("Creators", 1, 2, "");
    s.Invitations[2][6] = "";
    s.Invitations[3][0] = "INV-001";
    const r = validate(s);
    expect(codes(r).sort()).toEqual(["DUPLICATE_INVITE_ID", "MISSING_VALUE", "MISSING_VALUE"]);
  });

  it("warns (but stays valid) when invitations use different manager emails", () => {
    const r = validate(withCell("Invitations", 1, 6, "other.manager@glowleaf.example.com"));
    expect(r.valid).toBe(true);
    expect(r.warnings.map((w) => w.code)).toContain("MULTIPLE_MANAGERS");
  });
});

describe("parseFee", () => {
  it.each([
    [12000, 12000],
    ["12000", 12000],
    ["12,000", 12000],
    ["₹ 12,500", 12500],
    ["Rs. 9000", 9000],
    ["INR 7000", 7000],
    ["", null],
    ["free", null],
    [-1, null],
    [null, null],
  ])("parseFee(%j) = %j", (input, expected) => {
    expect(parseFee(input)).toBe(expected);
  });
});
