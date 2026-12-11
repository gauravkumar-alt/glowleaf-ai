import { loadConfig } from "@/lib/config";
import { UploadWorkbook } from "./UploadWorkbook";

export const dynamic = "force-dynamic";

export default function UploadPage() {
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-stone-900">
          Upload campaign
        </h1>
      </header>
      <UploadWorkbook liveEmail={loadConfig().email.mode === "live"} />
    </div>
  );
}
