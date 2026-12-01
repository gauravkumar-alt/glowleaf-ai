import { loadConfig } from "@/lib/config";
import { UploadWorkbook } from "./UploadWorkbook";

export const dynamic = "force-dynamic";

export default function UploadPage() {
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-stone-900">Upload campaign</h1>
        <p className="mt-1 text-sm text-stone-500">
          Upload the campaign workbook. Every sheet, column and row is checked before a single email is sent.
        </p>
      </header>
      <UploadWorkbook liveEmail={loadConfig().email.mode === "live"} />
    </div>
  );
}
