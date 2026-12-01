import Link from "next/link";
import { INVITATION_STATUSES, type InvitationStatus } from "@/lib/domain/types";
import { CheckInboxButton } from "@/components/CheckInboxButton";
import { loadConfig } from "@/lib/config";
import { getService } from "@/lib/server/container";
import { TrackerTable } from "./TrackerTable";

export const dynamic = "force-dynamic";

export default async function TrackerPage({ searchParams }: { searchParams: Promise<{ status?: string; q?: string }> }) {
  const { status, q } = await searchParams;
  const view = await getService().getCampaignView();
  const initialStatus = INVITATION_STATUSES.includes(status as InvitationStatus) ? (status as InvitationStatus) : "ALL";

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex flex-col gap-1">
        <p className="text-xs font-medium uppercase tracking-wider text-leaf-700">Campaign tracker</p>
        <h1 className="text-2xl font-semibold tracking-tight text-stone-900">{view ? view.campaign.name : "No campaign yet"}</h1>
        <p className="text-sm text-stone-500">
          {view
            ? `${view.stats.total} invitations · ${view.stats.resolved} resolved · ${view.stats.negotiating + view.stats.pending} open`
            : "Start a campaign to track every invitation here."}
        </p>
        </div>
        {view && loadConfig().email.mode === "live" && <CheckInboxButton />}
      </header>
      {view ? (
        <TrackerTable records={view.records} initialStatus={initialStatus} initialQuery={typeof q === "string" ? q : ""} />
      ) : (
        <Link href="/upload" className="inline-flex rounded-lg bg-leaf-600 px-4 py-2 text-sm font-medium text-white hover:bg-leaf-700">
          Upload campaign
        </Link>
      )}
    </div>
  );
}
