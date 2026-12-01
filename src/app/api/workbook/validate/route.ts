import { NextResponse } from "next/server";
import { getService } from "@/lib/server/container";
import { readWorkbookInput } from "@/lib/server/workbook-input";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/workbook/validate
 * Body: multipart "file" (.xlsx), raw .xlsx bytes, or JSON { "sheets": { "Creators": [...], "Invitations": [...] } }.
 * Always returns JSON. 200 = checked (see `valid`); 400 = the request itself was unusable.
 * Every issue has message + sheet/row/column + why + fix. `preview` holds the sheets as displayed.
 * Read-only: never sends email or stores anything, so retries are always safe.
 */
export async function POST(req: Request) {
  try {
    const input = await readWorkbookInput(req);
    if ("error" in input) return NextResponse.json({ valid: false, errors: [input.error], warnings: [] }, { status: 400 });
    const result = await getService().validateWorkbook(input.data);
    return NextResponse.json({
      valid: result.valid,
      errors: result.errors,
      warnings: result.warnings,
      summary: { creators: result.creators.length, invitations: result.invitations.length, errors: result.errors.length, warnings: result.warnings.length },
      creators: result.creators,
      invitations: result.invitations,
      preview: result.preview ?? null,
    });
  } catch {
    return NextResponse.json(
      { valid: false, errors: [{ code: "UNREADABLE_FILE", message: "The upload could not be processed.", fix: "Save the file as .xlsx and try again." }], warnings: [] },
      { status: 400 },
    );
  }
}
