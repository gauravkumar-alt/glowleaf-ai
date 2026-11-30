import Link from "next/link";
import { getService } from "@/lib/server/container";

export const dynamic = "force-dynamic";

const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;

export default async function OverviewPage() {
  const view = await getService().getCampaignView();
  const s = view?.stats;

  const stats = [
    { label: "Total invitations", value: String(s?.total ?? 0) },
    { label: "Confirmed", value: String(s?.confirmed ?? 0), tone: "text-leaf-700" },
    { label: "Declined", value: String(s?.declined ?? 0), tone: "text-rose-700" },
    { label: "No response", value: String(s?.noResponse ?? 0), tone: "text-stone-600" },
    { label: "Escalations", value: String(s?.escalated ?? 0), tone: "text-amber-700" },
    { label: "Completion", value: `${s?.completionPct ?? 0}%` },
  ];

  return (
    <div className="space-y-8">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-stone-900">Overview</h1>
          <p className="mt-1 text-sm text-stone-500">
            {view ? `${view.campaign.name} · started ${new Date(view.campaign.createdAt).toLocaleDateString("en-IN")}` : "Creator outreach and negotiation across your active campaign."}
          </p>
        </div>
        <div className="flex gap-2">
          {view && (
            <Link href="/simulator" className="inline-flex items-center rounded-lg border border-stone-200 bg-white px-4 py-2 text-sm text-stone-700 hover:bg-stone-50">
              Open simulator
            </Link>
          )}
          <Link href="/upload" className="inline-flex items-center rounded-lg bg-leaf-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-leaf-700">
            Upload campaign
          </Link>
        </div>
      </header>

      <section className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
        {stats.map((st) => (
          <div key={st.label} className="rounded-xl border border-stone-200 bg-white p-4">
            <p className="text-xs text-stone-500">{st.label}</p>
            <p className={`mt-2 text-2xl font-semibold tabular-nums ${st.tone ?? "text-stone-900"}`}>{st.value}</p>
          </div>
        ))}
      </section>

      {view && s ? (
        <section className="rounded-xl border border-stone-200 bg-white p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="text-sm font-semibold text-stone-800">Campaign progress</p>
            <p className="text-sm text-stone-500">
              Committed spend <span className="font-semibold tabular-nums text-stone-900">{inr(s.committedSpend)}</span>
            </p>
          </div>
          <div className="mt-3 flex h-2.5 overflow-hidden rounded-full bg-stone-100">
            {[
              [s.confirmed, "bg-leaf-500"],
              [s.escalated, "bg-amber-400"],
              [s.declined, "bg-rose-400"],
              [s.noResponse, "bg-stone-300"],
              [s.negotiating, "bg-sky-400"],
            ].map(([n, cls]) => (
              <div key={cls as string} className={cls as string} style={{ width: `${((n as number) / s.total) * 100}%` }} />
            ))}
          </div>
          <p className="mt-2 text-xs text-stone-500">
            {s.resolved} of {s.total} resolved · {s.negotiating} negotiating · {s.pending} awaiting first reply
          </p>
        </section>
      ) : (
        <section className="rounded-xl border border-dashed border-leaf-200 bg-leaf-50/50 px-6 py-12 text-center">
          <p className="text-sm font-medium text-leaf-900">No campaign yet</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-stone-500">
            Upload a workbook with a Creators sheet and an Invitations sheet. It is validated before any email goes out.
          </p>
        </section>
      )}
    </div>
  );
}
