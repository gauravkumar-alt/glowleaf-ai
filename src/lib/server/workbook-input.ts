/**
 * Reads a workbook from a request in any supported form:
 *   - multipart/form-data with a "file" field (.xlsx upload)
 *   - raw .xlsx bytes as the body
 *   - JSON { "sheets": { "Creators": [[…header…], […row…]], "Invitations": [[…], …] } }
 *     (used by the upload page after the manager edits cells; also handy for automated tests)
 * Everything becomes .xlsx bytes, so validation and campaign start use one code path.
 */
import { buildWorkbookBytes, type SheetSpec } from "@/lib/domain/sample-workbook";
import { MAX_FILE_BYTES, MAX_ROWS_PER_SHEET } from "@/lib/domain/workbook";

export type WorkbookInput = { data: Uint8Array } | { error: { code: string; message: string } };

const tooLarge = { error: { code: "FILE_TOO_LARGE", message: `File is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB.` } };

/** Checks the JSON sheets shape strictly before building a workbook from it. */
export function sheetsFromJson(value: unknown): SheetSpec | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length === 0 || entries.length > 5) return null;
  const out: SheetSpec = {};
  for (const [name, rows] of entries) {
    if (typeof name !== "string" || name.length > 31 || !Array.isArray(rows) || rows.length > MAX_ROWS_PER_SHEET + 5) return null;
    const clean: (string | number | null)[][] = [];
    for (const row of rows) {
      if (!Array.isArray(row) || row.length > 40) return null;
      const cells: (string | number | null)[] = [];
      for (const c of row) {
        if (c === null || typeof c === "number") cells.push(c === null || Number.isFinite(c) ? c : null);
        else if (typeof c === "string" && c.length <= 2000) cells.push(c);
        else if (c === undefined) cells.push(null);
        else return null;
      }
      clean.push(cells);
    }
    out[name] = clean;
  }
  return out;
}

export async function readWorkbookInput(req: Request): Promise<WorkbookInput> {
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > MAX_FILE_BYTES + 64 * 1024) return tooLarge;
  const type = req.headers.get("content-type") ?? "";

  if (type.includes("application/json")) {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return { error: { code: "BAD_REQUEST", message: "Body is not valid JSON." } };
    }
    const sheets = sheetsFromJson((body as { sheets?: unknown })?.sheets);
    if (!sheets) return { error: { code: "BAD_REQUEST", message: 'JSON must be { "sheets": { "Creators": [[...],...], "Invitations": [[...],...] } } with text/number cells.' } };
    return { data: buildWorkbookBytes(sheets) };
  }
  if (type.includes("multipart/form-data")) {
    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof Blob)) return { error: { code: "NO_FILE", message: 'No file uploaded. Send the workbook in a form field named "file".' } };
    if (file.size > MAX_FILE_BYTES) return tooLarge;
    return { data: new Uint8Array(await file.arrayBuffer()) };
  }
  const buf = new Uint8Array(await req.arrayBuffer());
  if (buf.byteLength === 0) return { error: { code: "NO_FILE", message: "Request body is empty." } };
  if (buf.byteLength > MAX_FILE_BYTES) return tooLarge;
  return { data: buf };
}
