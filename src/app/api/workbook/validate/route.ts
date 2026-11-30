import { NextResponse } from "next/server";
import { MAX_FILE_BYTES, validateWorkbookBuffer } from "@/lib/domain/workbook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/workbook/validate
 * Body: multipart/form-data with field "file" (.xlsx)  — or the raw .xlsx bytes as the body.
 * Always returns JSON. 200 = the file was checked (see `valid`); 400 = request itself was unusable.
 * Read-only: never sends email or stores anything, so retries are always safe.
 */
export async function POST(req: Request) {
  try {
    const bytes = await readUpload(req);
    if ("error" in bytes) return NextResponse.json({ valid: false, errors: [bytes.error], warnings: [] }, { status: 400 });
    const result = validateWorkbookBuffer(bytes.data);
    return NextResponse.json({
      valid: result.valid,
      errors: result.errors,
      warnings: result.warnings,
      summary: { creators: result.creators.length, invitations: result.invitations.length },
      creators: result.creators,
      invitations: result.invitations,
    });
  } catch {
    return NextResponse.json(
      { valid: false, errors: [{ code: "UNREADABLE_FILE", message: "The upload could not be processed." }], warnings: [] },
      { status: 400 },
    );
  }
}

type Upload = { data: Uint8Array } | { error: { code: string; message: string } };

async function readUpload(req: Request): Promise<Upload> {
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > MAX_FILE_BYTES + 64 * 1024) {
    return { error: { code: "FILE_TOO_LARGE", message: `File is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB.` } };
  }
  const type = req.headers.get("content-type") ?? "";
  if (type.includes("multipart/form-data")) {
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof Blob)) return { error: { code: "NO_FILE", message: 'No file uploaded. Send the workbook in a form field named "file".' } };
    if (file.size > MAX_FILE_BYTES) return { error: { code: "FILE_TOO_LARGE", message: `File is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB.` } };
    return { data: new Uint8Array(await file.arrayBuffer()) };
  }
  const buf = new Uint8Array(await req.arrayBuffer());
  if (buf.byteLength === 0) return { error: { code: "NO_FILE", message: "Request body is empty." } };
  return { data: buf };
}
