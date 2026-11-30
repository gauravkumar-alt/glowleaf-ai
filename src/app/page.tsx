import Link from "next/link";

const STATS = [
  { label: "Total invitations", value: "0" },
  { label: "Confirmed", value: "0", tone: "text-leaf-700" },
  { label: "Declined", value: "0", tone: "text-rose-700" },
  { label: "No response", value: "0", tone: "text-stone-600" },
  { label: "Escalations", value: "0", tone: "text-amber-700" },
  { label: "Completion", value: "0%" },
];

export default function OverviewPage() {
  return (
    <div className="space-y-8">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-stone-900">Overview</h1>
          <p className="mt-1 text-sm text-stone-500">Creator outreach and negotiation across your active campaign.</p>
        </div>
        <Link
          href="/upload"
          className="inline-flex items-center justify-center rounded-lg bg-leaf-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-leaf-700"
        >
          Upload campaign
        </Link>
      </header>

      <section className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
        {STATS.map((s) => (
          <div key={s.label} className="rounded-xl border border-stone-200 bg-white p-4">
            <p className="text-xs text-stone-500">{s.label}</p>
            <p className={`mt-2 text-2xl font-semibold tabular-nums ${s.tone ?? "text-stone-900"}`}>{s.value}</p>
          </div>
        ))}
      </section>

      <section className="rounded-xl border border-dashed border-leaf-200 bg-leaf-50/50 px-6 py-12 text-center">
        <p className="text-sm font-medium text-leaf-900">No campaign yet</p>
        <p className="mx-auto mt-1 max-w-md text-sm text-stone-500">
          Upload a workbook with a Creators sheet and an Invitations sheet. It is validated before any email goes out.
        </p>
      </section>
    </div>
  );
}
