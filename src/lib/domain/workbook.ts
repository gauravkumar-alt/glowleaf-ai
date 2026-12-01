/**
 * Workbook parsing + validation. Pure, deterministic, never throws on bad input:
 * every problem becomes a ValidationIssue so the manager sees the exact error.
 */
import * as XLSX from "xlsx";
import type { Creator, Invitation } from "./types";

export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_ROWS_PER_SHEET = 500;

export type IssueCode =
  | "UNREADABLE_FILE"
  | "FILE_TOO_LARGE"
  | "MISSING_SHEET"
  | "MISSING_COLUMN"
  | "EMPTY_SHEET"
  | "TOO_MANY_ROWS"
  | "MISSING_VALUE"
  | "INVALID_EMAIL"
  | "INVALID_FEE"
  | "MAX_BELOW_STANDARD"
  | "INVALID_ID"
  | "DUPLICATE_CREATOR_ID"
  | "DUPLICATE_INVITE_ID"
  | "UNKNOWN_CREATOR"
  | "DUPLICATE_CREATOR_INVITE"
  | "INVALID_DATE"
  | "PAST_DEADLINE"
  | "SHARED_CREATOR_EMAIL"
  | "MULTIPLE_MANAGERS"
  | "ALREADY_STARTED"
  | "OPEN_ELSEWHERE";

export interface ValidationIssue {
  code: IssueCode;
  message: string;
  sheet?: string;
  row?: number; // Excel row number as the manager sees it
  column?: string;
  /** Why this matters (plain language). */
  why?: string;
  /** What to do to fix it. */
  fix?: string;
}

/** The sheet as the manager sees it (formatted text), so the UI can highlight and edit cells. */
export interface SheetPreview {
  name: string;
  headerRow: number;
  headers: string[];
  rows: { rowNumber: number; cells: string[] }[];
}

export interface WorkbookValidationResult {
  valid: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  creators: Creator[];
  invitations: Invitation[];
  /** Present whenever the two sheets could be read, valid or not. */
  preview?: { Creators?: SheetPreview; Invitations?: SheetPreview };
}

export interface ValidateOptions {
  /** Today's date (YYYY-MM-DD) for past-deadline warnings. Omit to skip that check. */
  today?: string;
}

// ---------- column definitions ----------

interface ColumnDef<K extends string> {
  key: K;
  label: string; // canonical header shown in errors
  aliases: string[]; // normalised alternatives
  optional?: boolean; // may be absent (e.g. Mesa's template has no Product column)
}

const CREATOR_COLUMNS: ColumnDef<keyof Creator>[] = [
  { key: "creatorId", label: "Creator ID", aliases: ["creator id", "creatorid", "id"] },
  { key: "name", label: "Creator Name", aliases: ["creator name", "name"] },
  { key: "email", label: "Email", aliases: ["email", "creator email", "email address"] },
  { key: "niche", label: "Niche", aliases: ["niche", "category"] },
  { key: "standardFee", label: "Standard Fee", aliases: ["standard fee"] },
  { key: "maxFee", label: "Maximum Approved Fee", aliases: ["maximum approved fee", "max approved fee", "maximum fee", "max fee"] },
];

const INVITATION_COLUMNS: ColumnDef<keyof Invitation>[] = [
  { key: "inviteId", label: "Invite ID", aliases: ["invite id", "invitation id", "inviteid"] },
  { key: "creatorId", label: "Creator ID", aliases: ["creator id", "creatorid"] },
  { key: "campaign", label: "Campaign", aliases: ["campaign", "campaign name"] },
  { key: "product", label: "Product", aliases: ["product", "product name"], optional: true },
  { key: "deliverables", label: "Deliverables", aliases: ["deliverables"] },
  { key: "postingDeadline", label: "Posting Deadline", aliases: ["posting deadline", "post deadline", "deadline", "posting date", "post date", "due date"] },
  { key: "managerEmail", label: "Manager Email", aliases: ["manager email", "brand manager email"] },
];

const SHEET_CREATORS = "Creators";
const SHEET_INVITATIONS = "Invitations";

// ---------- helpers ----------

const normalise = (s: string) =>
  s
    .toLowerCase()
    .replace(/\(.*?\)/g, " ") // drop "(₹)", "(INR)" etc.
    .replace(/[_\-.:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ID_RE = /^[A-Za-z0-9_-]+$/;

export const isValidEmail = (s: string) => EMAIL_RE.test(s);

function cellToString(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  if (typeof v === "boolean") return String(v);
  return String(v).trim();
}

/** Parses "12000", "12,000", "₹12,000", "Rs. 12000", 12000. Returns null if not a positive amount. */
export function parseFee(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v > 0 ? v : null;
  if (typeof v !== "string") return null;
  const cleaned = v.replace(/₹|inr|rs\.?|,|\s/gi, "");
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) && n > 0 ? n : null;
}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };

/**
 * Turns a deadline cell into YYYY-MM-DD, or null if it is not a real date.
 * Accepts Excel dates, 2027-01-15, 15/01/2027 (day first, Indian style; 01/31/2027 is read as month first),
 * 15-01-27, "15 Jan 2027", "Jan 15, 2027".
 */
export function parseDeadline(v: unknown): string | null {
  const iso = (y: number, m: number, d: number) => {
    if (y < 100) y += 2000;
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (y < 2000 || y > 2100 || dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
    return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  };
  if (typeof v === "number" && Number.isFinite(v) && v > 0) {
    const d = XLSX.SSF.parse_date_code(v);
    return d ? iso(d.y, d.m, d.d) : null;
  }
  const s = cellToString(v).toLowerCase().replace(/(\d)(st|nd|rd|th)\b/g, "$1").replace(/,/g, " ").replace(/\s+/g, " ").trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:t.*)?$/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/);
  if (m) {
    const a = +m[1];
    const b = +m[2];
    return b > 12 && a <= 12 ? iso(+m[3], a, b) : iso(+m[3], b, a);
  }
  const monthOf = (name: string) => MONTHS[name.slice(0, 4)] ?? MONTHS[name.slice(0, 3)];
  m = s.match(/^(\d{1,2}) ([a-z]{3,9})\.? (\d{4})$/);
  if (m && monthOf(m[2])) return iso(+m[3], monthOf(m[2]), +m[1]);
  m = s.match(/^([a-z]{3,9})\.? (\d{1,2}) (\d{4})$/);
  if (m && monthOf(m[1])) return iso(+m[3], monthOf(m[1]), +m[2]);
  return null;
}

function deadlineToString(v: unknown): string {
  if (typeof v === "number" && Number.isFinite(v) && v > 0) {
    const d = XLSX.SSF.parse_date_code(v);
    if (d && d.y > 1900) {
      return `${d.y}-${String(d.m).padStart(2, "0")}-${String(d.d).padStart(2, "0")}`;
    }
  }
  return cellToString(v);
}

function looksLikeExcel(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  const zip = bytes[0] === 0x50 && bytes[1] === 0x4b; // .xlsx (PK zip)
  const ole = bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0; // legacy .xls
  return zip || ole;
}

interface ParsedSheet {
  name: string;
  headerRow: number; // Excel row number of the header
  headers: string[];
  rows: { rowNumber: number; cells: unknown[]; display: string[] }[];
}

function readSheet(wb: XLSX.WorkBook, wanted: string): ParsedSheet | null {
  const actual = wb.SheetNames.find((n) => normalise(n) === normalise(wanted));
  if (!actual) return null;
  const ws = wb.Sheets[actual];
  if (!ws || !ws["!ref"]) return { name: actual, headerRow: 1, headers: [], rows: [] };
  const startRow = XLSX.utils.decode_range(ws["!ref"]).s.r + 1;
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: "", blankrows: true, raw: true });
  // Same grid as Excel displays it (dates/currency formatted), for the on-screen preview.
  const shown = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: "", blankrows: true, raw: false });
  // header = first non-blank row
  let h = 0;
  while (h < matrix.length && matrix[h].every((c) => cellToString(c) === "")) h++;
  if (h >= matrix.length) return { name: actual, headerRow: startRow, headers: [], rows: [] };
  const headers = matrix[h].map(cellToString);
  const rows = matrix
    .slice(h + 1)
    .map((cells, i) => ({ rowNumber: startRow + h + 1 + i, cells, display: (shown[h + 1 + i] ?? []).map(cellToString) }))
    .filter((r) => r.cells.some((c) => cellToString(c) !== ""));
  return { name: actual, headerRow: startRow + h, headers, rows };
}

function mapColumns<K extends string>(
  sheet: ParsedSheet,
  defs: ColumnDef<K>[],
  errors: ValidationIssue[],
): Record<K, number> | null {
  const normHeaders = sheet.headers.map(normalise);
  const map = {} as Record<K, number>;
  let ok = true;
  for (const def of defs) {
    const idx = normHeaders.findIndex((h) => def.aliases.includes(h));
    if (idx === -1 && def.optional) {
      map[def.key] = -1;
    } else if (idx === -1) {
      ok = false;
      errors.push({
        code: "MISSING_COLUMN",
        sheet: sheet.name,
        column: def.label,
        message: `Sheet "${sheet.name}" is missing the required column "${def.label}".`,
      });
    } else map[def.key] = idx;
  }
  return ok ? map : null;
}

// ---------- main entry ----------

export function validateWorkbookBuffer(input: ArrayBuffer | Uint8Array, opts: ValidateOptions = {}): WorkbookValidationResult {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];
  const out: { preview?: WorkbookValidationResult["preview"] } = {};
  const fail = (): WorkbookValidationResult => ({ valid: false, errors: explainAll(errors), warnings: explainAll(warnings), creators: [], invitations: [], preview: out.preview });

  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength > MAX_FILE_BYTES) {
    errors.push({ code: "FILE_TOO_LARGE", message: `File is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB.` });
    return fail();
  }
  if (!looksLikeExcel(bytes)) {
    errors.push({ code: "UNREADABLE_FILE", message: "This file is not an Excel workbook (.xlsx). Please upload the campaign workbook." });
    return fail();
  }

  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(bytes, { type: "array", cellDates: false, cellFormula: false, cellHTML: false });
  } catch {
    errors.push({ code: "UNREADABLE_FILE", message: "The workbook could not be read. It may be corrupted or password-protected." });
    return fail();
  }

  // 1. Both sheets exist
  const cSheet = readSheet(wb, SHEET_CREATORS);
  const iSheet = readSheet(wb, SHEET_INVITATIONS);
  for (const [s, name] of [[cSheet, SHEET_CREATORS], [iSheet, SHEET_INVITATIONS]] as const) {
    if (!s)
      errors.push({
        code: "MISSING_SHEET",
        sheet: name,
        message: `The workbook has no sheet named "${name}". Found: ${wb.SheetNames.map((n) => `"${n}"`).join(", ") || "none"}.`,
      });
  }
  const toPreview = (p: ParsedSheet): SheetPreview => ({
    name: p.name,
    headerRow: p.headerRow,
    headers: p.headers,
    rows: p.rows.slice(0, MAX_ROWS_PER_SHEET).map((r) => ({ rowNumber: r.rowNumber, cells: p.headers.map((_, i) => r.display[i] ?? "") })),
  });
  out.preview = { ...(cSheet ? { Creators: toPreview(cSheet) } : {}), ...(iSheet ? { Invitations: toPreview(iSheet) } : {}) };
  if (!cSheet || !iSheet) return fail();

  // 2. Required columns exist
  const cMap = mapColumns(cSheet, CREATOR_COLUMNS, errors);
  const iMap = mapColumns(iSheet, INVITATION_COLUMNS, errors);
  if (!cMap || !iMap) return fail();

  for (const s of [cSheet, iSheet]) {
    if (s.rows.length === 0) errors.push({ code: "EMPTY_SHEET", sheet: s.name, message: `Sheet "${s.name}" has no data rows.` });
    if (s.rows.length > MAX_ROWS_PER_SHEET)
      errors.push({ code: "TOO_MANY_ROWS", sheet: s.name, message: `Sheet "${s.name}" has ${s.rows.length} rows; the limit is ${MAX_ROWS_PER_SHEET}.` });
  }
  if (errors.length) return fail();

  // 3. Creators
  const creators: Creator[] = [];
  const emailOwner = new Map<string, { id: string; row: number }>();
  const creatorIds = new Map<string, number>(); // id -> first row
  for (const { rowNumber: row, cells } of cSheet.rows) {
    const at = (k: keyof Creator) => cells[cMap[k]];
    const sheet = cSheet.name;
    let rowOk = true;
    const need = (k: keyof Creator, label: string) => {
      const v = cellToString(at(k));
      if (!v) {
        rowOk = false;
        errors.push({ code: "MISSING_VALUE", sheet, row, column: label, message: `${sheet} row ${row}: "${label}" is empty.` });
      }
      return v;
    };

    const creatorId = need("creatorId", "Creator ID");
    const name = need("name", "Creator Name");
    const email = need("email", "Email");
    const niche = need("niche", "Niche");

    if (creatorId && !ID_RE.test(creatorId)) {
      rowOk = false;
      errors.push({ code: "INVALID_ID", sheet, row, column: "Creator ID", message: `${sheet} row ${row}: Creator ID "${creatorId}" may only contain letters, numbers, "-" and "_".` });
    }
    if (creatorId) {
      const first = creatorIds.get(creatorId);
      if (first !== undefined) {
        rowOk = false;
        errors.push({ code: "DUPLICATE_CREATOR_ID", sheet, row, column: "Creator ID", message: `${sheet} row ${row}: Creator ID "${creatorId}" is already used on row ${first}.` });
      } else creatorIds.set(creatorId, row);
    }
    if (email && !isValidEmail(email)) {
      rowOk = false;
      errors.push({ code: "INVALID_EMAIL", sheet, row, column: "Email", message: `${sheet} row ${row}: "${email}" is not a valid email address.` });
    }

    const stdRaw = at("standardFee");
    const maxRaw = at("maxFee");
    const standardFee = parseFee(stdRaw);
    const maxFee = parseFee(maxRaw);
    for (const [val, raw, label] of [[standardFee, stdRaw, "Standard Fee"], [maxFee, maxRaw, "Maximum Approved Fee"]] as const) {
      if (val === null) {
        rowOk = false;
        const empty = cellToString(raw) === "";
        errors.push({
          code: empty ? "MISSING_VALUE" : "INVALID_FEE",
          sheet,
          row,
          column: label,
          message: empty
            ? `${sheet} row ${row}: "${label}" is empty.`
            : `${sheet} row ${row}: "${label}" must be a positive amount (got "${cellToString(raw)}").`,
        });
      }
    }
    if (standardFee !== null && maxFee !== null && maxFee < standardFee) {
      rowOk = false;
      errors.push({
        code: "MAX_BELOW_STANDARD",
        sheet,
        row,
        column: "Maximum Approved Fee",
        message: `${sheet} row ${row}: Maximum Approved Fee (${maxFee}) is lower than Standard Fee (${standardFee}).`,
      });
    }

    if (rowOk) {
      creators.push({ creatorId, name, email, niche, standardFee: standardFee!, maxFee: maxFee! });
      const other = emailOwner.get(email.toLowerCase());
      if (other && other.id !== creatorId) {
        warnings.push({
          code: "SHARED_CREATOR_EMAIL",
          sheet,
          row,
          column: "Email",
          message: `${sheet} row ${row}: ${creatorId} uses the same email as ${other.id} (row ${other.row}).`,
        });
      } else if (!other) emailOwner.set(email.toLowerCase(), { id: creatorId, row });
    }
  }

  // 4. Invitations
  const invitations: Invitation[] = [];
  const inviteIds = new Map<string, number>();
  const creatorInvites = new Map<string, number>();
  const managers = new Set<string>();
  for (const { rowNumber: row, cells } of iSheet.rows) {
    const sheet = iSheet.name;
    let rowOk = true;
    const need = (k: keyof Invitation, label: string) => {
      if (iMap[k] === -1) return ""; // optional column not in this workbook
      const raw = cells[iMap[k]];
      const v = k === "postingDeadline" ? deadlineToString(raw) : cellToString(raw);
      if (!v) {
        rowOk = false;
        errors.push({ code: "MISSING_VALUE", sheet, row, column: label, message: `${sheet} row ${row}: "${label}" is empty.` });
      }
      return v;
    };

    const inviteId = need("inviteId", "Invite ID");
    const creatorId = need("creatorId", "Creator ID");
    const campaign = need("campaign", "Campaign");
    // Product is optional: if the column exists, each row must fill it; if not, emails omit it.
    const product = need("product", "Product");
    const deliverables = need("deliverables", "Deliverables");
    const postingDeadline = need("postingDeadline", "Posting Deadline");
    const managerEmail = need("managerEmail", "Manager Email");

    if (inviteId && !ID_RE.test(inviteId)) {
      rowOk = false;
      errors.push({ code: "INVALID_ID", sheet, row, column: "Invite ID", message: `${sheet} row ${row}: Invite ID "${inviteId}" may only contain letters, numbers, "-" and "_".` });
    }
    if (inviteId) {
      const first = inviteIds.get(inviteId);
      if (first !== undefined) {
        rowOk = false;
        errors.push({ code: "DUPLICATE_INVITE_ID", sheet, row, column: "Invite ID", message: `${sheet} row ${row}: Invite ID "${inviteId}" is already used on row ${first}.` });
      } else inviteIds.set(inviteId, row);
    }
    if (creatorId && !creatorIds.has(creatorId)) {
      rowOk = false;
      errors.push({ code: "UNKNOWN_CREATOR", sheet, row, column: "Creator ID", message: `${sheet} row ${row}: Creator ID "${creatorId}" does not exist in the Creators sheet.` });
    }
    if (managerEmail && !isValidEmail(managerEmail)) {
      rowOk = false;
      errors.push({ code: "INVALID_EMAIL", sheet, row, column: "Manager Email", message: `${sheet} row ${row}: "${managerEmail}" is not a valid manager email address.` });
    }
    let deadline = postingDeadline;
    if (postingDeadline) {
      const iso = parseDeadline(cells[iMap.postingDeadline]);
      if (!iso) {
        rowOk = false;
        errors.push({ code: "INVALID_DATE", sheet, row, column: "Posting Deadline", message: `${sheet} row ${row}: "${postingDeadline}" is not a valid date.` });
      } else {
        deadline = iso;
        if (opts.today && iso < opts.today) {
          warnings.push({ code: "PAST_DEADLINE", sheet, row, column: "Posting Deadline", message: `${sheet} row ${row}: posting deadline ${iso} is in the past.` });
        }
      }
    }
    if (creatorId && campaign) {
      const key = `${creatorId}|${campaign.trim().toLowerCase()}`;
      const first = creatorInvites.get(key);
      if (first !== undefined) {
        rowOk = false;
        errors.push({
          code: "DUPLICATE_CREATOR_INVITE",
          sheet,
          row,
          column: "Creator ID",
          message: `${sheet} row ${row}: ${creatorId} is already invited to "${campaign}" on row ${first}.`,
        });
      } else creatorInvites.set(key, row);
    }

    if (rowOk) {
      managers.add(managerEmail.toLowerCase());
      invitations.push({ inviteId, creatorId, campaign, product, deliverables, postingDeadline: deadline, managerEmail });
    }
  }

  if (managers.size > 1) {
    warnings.push({
      code: "MULTIPLE_MANAGERS",
      sheet: iSheet.name,
      column: "Manager Email",
      message: `Invitations use ${managers.size} different manager emails. Each manager will receive escalations and a summary for their own invitations.`,
    });
  }

  if (errors.length) return fail();
  return { valid: true, errors, warnings: explainAll(warnings), creators, invitations, preview: out.preview };
}

// ---------- plain-language explanations ----------

const REQUIRED_WHY: Record<string, string> = {
  Email: "Without an email address the creator cannot be contacted.",
  "Manager Email": "Escalations and the final summary are sent to this address.",
  "Creator ID": "Invitations are linked to creators by this ID.",
  "Standard Fee": "The opening offer is the standard fee.",
  "Maximum Approved Fee": "The agent needs a ceiling it may never exceed.",
  "Posting Deadline": "Creators need to know when to post.",
};

/** Adds "why it matters" and "how to fix" to an issue (unless already present). */
export function explain(i: ValidationIssue): ValidationIssue {
  if (i.why && i.fix) return i;
  const where = i.sheet && i.row ? `${i.sheet} row ${i.row}` : i.sheet ?? "the workbook";
  const col = i.column ? `"${i.column}"` : "this field";
  const table: Record<IssueCode, [string, string]> = {
    UNREADABLE_FILE: ["The agent can only read Excel workbooks.", "Save the file as an Excel Workbook (.xlsx) and upload it again."],
    FILE_TOO_LARGE: ["Very large files are slow to process and usually contain data that does not belong.", "Delete unused sheets and rows, or split the campaign, so the file is under 5 MB."],
    MISSING_SHEET: ["Creators and invitations are read from two specific sheets.", `Add a sheet named exactly "${i.sheet}" (or rename the existing tab).`],
    MISSING_COLUMN: ["Every invitation needs this information before any email can be sent.", `Add a column headed ${col} to the ${i.sheet} sheet.`],
    EMPTY_SHEET: ["There is nobody to invite.", `Add at least one data row below the header row in ${i.sheet}.`],
    TOO_MANY_ROWS: ["One campaign is limited to 500 rows per sheet.", "Split the workbook into smaller campaigns."],
    MISSING_VALUE: [REQUIRED_WHY[i.column ?? ""] ?? "This information goes into the outreach email.", `Fill in ${col} in ${where}.`],
    INVALID_EMAIL: ["Emails to a malformed address cannot be delivered.", `Correct ${col} in ${where}, e.g. name@example.com.`],
    INVALID_FEE: ["Fees must be positive amounts so offers and limits can be calculated.", `Enter a positive number in ${col} (${where}), e.g. 12000 or ₹12,000.`],
    MAX_BELOW_STANDARD: [
      "The agent opens at the standard fee and may never go above the maximum, so the maximum cannot be lower than the opening offer.",
      `In ${where}, raise the Maximum Approved Fee to at least the Standard Fee, or lower the Standard Fee.`,
    ],
    INVALID_ID: ["IDs appear in email subjects like [INV-001] and are used to match replies.", `Use only letters, numbers, "-" and "_" in ${col} (${where}), e.g. INV-001.`],
    DUPLICATE_CREATOR_ID: ["Each Creator ID must point to exactly one creator.", `Give the creator in ${where} a unique ID, or delete the duplicate row.`],
    DUPLICATE_INVITE_ID: ["Replies are matched by invitation ID, so duplicates would mix up two negotiations.", `Give the invitation in ${where} a unique Invite ID.`],
    UNKNOWN_CREATOR: ["This invitation has no creator to email.", `Add the creator to the Creators sheet, or correct the Creator ID in ${where}.`],
    DUPLICATE_CREATOR_INVITE: ["The same creator would get two offers for the same campaign.", `Delete one of the two rows (${where}).`],
    INVALID_DATE: ["Creators need a clear posting deadline in their offer.", `Use a date like 2027-01-15 or 15/01/2027 in ${where}.`],
    PAST_DEADLINE: ["Creators cannot post before a date that has already passed.", `Check the deadline in ${where} and update it if the campaign is still running.`],
    SHARED_CREATOR_EMAIL: [
      "Replies from a shared address can only be told apart by their invitation, so matching relies on the per-invitation reply address.",
      "Fine for testing. For real campaigns, give each creator their own email address.",
    ],
    MULTIPLE_MANAGERS: ["Escalations and summaries are sent separately to each manager.", "No action needed if this is intended."],
    ALREADY_STARTED: ["Starting it again would email every creator a second time.", "Open the existing campaign instead, unless you really mean to run it again."],
    OPEN_ELSEWHERE: ["These creators would receive a second, separate offer.", "Make sure the other campaign is finished or that a second offer is intended."],
  };
  const [why, fix] = table[i.code];
  return { ...i, why: i.why ?? why, fix: i.fix ?? fix };
}

const explainAll = (issues: ValidationIssue[]) => issues.map(explain);
