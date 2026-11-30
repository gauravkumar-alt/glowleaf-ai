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
  | "MULTIPLE_MANAGERS";

export interface ValidationIssue {
  code: IssueCode;
  message: string;
  sheet?: string;
  row?: number; // Excel row number as the manager sees it
  column?: string;
}

export interface WorkbookValidationResult {
  valid: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  creators: Creator[];
  invitations: Invitation[];
}

// ---------- column definitions ----------

interface ColumnDef<K extends string> {
  key: K;
  label: string; // canonical header shown in errors
  aliases: string[]; // normalised alternatives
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
  { key: "product", label: "Product", aliases: ["product"] },
  { key: "deliverables", label: "Deliverables", aliases: ["deliverables"] },
  { key: "postingDeadline", label: "Posting Deadline", aliases: ["posting deadline", "deadline"] },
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
  rows: { rowNumber: number; cells: unknown[] }[];
}

function readSheet(wb: XLSX.WorkBook, wanted: string): ParsedSheet | null {
  const actual = wb.SheetNames.find((n) => normalise(n) === normalise(wanted));
  if (!actual) return null;
  const ws = wb.Sheets[actual];
  if (!ws || !ws["!ref"]) return { name: actual, headerRow: 1, headers: [], rows: [] };
  const startRow = XLSX.utils.decode_range(ws["!ref"]).s.r + 1;
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: "", blankrows: true, raw: true });
  // header = first non-blank row
  let h = 0;
  while (h < matrix.length && matrix[h].every((c) => cellToString(c) === "")) h++;
  if (h >= matrix.length) return { name: actual, headerRow: startRow, headers: [], rows: [] };
  const headers = matrix[h].map(cellToString);
  const rows = matrix
    .slice(h + 1)
    .map((cells, i) => ({ rowNumber: startRow + h + 1 + i, cells }))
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
    if (idx === -1) {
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

export function validateWorkbookBuffer(input: ArrayBuffer | Uint8Array): WorkbookValidationResult {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];
  const fail = (): WorkbookValidationResult => ({ valid: false, errors, warnings, creators: [], invitations: [] });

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

    if (rowOk) creators.push({ creatorId, name, email, niche, standardFee: standardFee!, maxFee: maxFee! });
  }

  // 4. Invitations
  const invitations: Invitation[] = [];
  const inviteIds = new Map<string, number>();
  const managers = new Set<string>();
  for (const { rowNumber: row, cells } of iSheet.rows) {
    const sheet = iSheet.name;
    let rowOk = true;
    const need = (k: keyof Invitation, label: string) => {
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

    if (rowOk) {
      managers.add(managerEmail.toLowerCase());
      invitations.push({ inviteId, creatorId, campaign, product, deliverables, postingDeadline, managerEmail });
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
  return { valid: true, errors, warnings, creators, invitations };
}
