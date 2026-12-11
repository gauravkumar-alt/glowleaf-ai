import { StatusBadge } from "@/components/StatusBadge";
import type { InvitationRecord, InvitationStatus } from "@/lib/domain/types";
import { inr } from "@/lib/format";

const TALLY: { status: InvitationStatus; label: string; cls: string }[] = [
  {
    status: "CONFIRMED",
    label: "confirmed",
    cls: "bg-leaf-50 text-leaf-800 ring-leaf-200",
  },
  {
    status: "DECLINED",
    label: "declined",
    cls: "bg-rose-50 text-rose-800 ring-rose-200",
  },
  {
    status: "ESCALATED",
    label: "escalated",
    cls: "bg-amber-50 text-amber-800 ring-amber-200",
  },
  {
    status: "NO_RESPONSE",
    label: "no response",
    cls: "bg-stone-100 text-stone-600 ring-stone-200",
  },
];

/**
 * The "Creator outreach summary" email, shown as an email card with one row per invitation.
 * The exact text that is emailed (INV-001 | CONFIRMED | 12000) is one click away.
 */
export function SummaryCard({
  records,
  remaining = [],
  to,
  subject,
  when,
  sent,
  text,
}: {
  records: InvitationRecord[];
  remaining?: string[];
  to: string;
  subject: string;
  /** e.g. "1 h ago", or null before it is sent */
  when: string | null;
  sent: boolean;
  text: string;
}) {
  const committed = records.reduce(
    (n, r) => n + (r.status === "CONFIRMED" ? (r.negotiatedFee ?? 0) : 0),
    0,
  );

  return (
    <section className="glass overflow-hidden rounded-2xl">
      {/* Email header */}
      <div className="flex items-start gap-3 border-b border-white/70 bg-white/40 px-5 py-4">
        <span className="btn-primary flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold text-white">
          G
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <p className="text-[15px] font-semibold tracking-tight text-stone-900">
              {subject}
            </p>
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${
                sent
                  ? "bg-leaf-50 text-leaf-800 ring-leaf-200"
                  : "bg-stone-100 text-stone-600 ring-stone-200"
              }`}
            >
              {sent ? "Sent" : `Waiting on ${remaining.length}`}
            </span>
          </div>
          <p className="mt-0.5 truncate text-xs text-stone-500">
            Glowleaf Partnerships → {to}
          </p>
        </div>
        {when && (
          <span className="shrink-0 text-xs text-stone-400">{when}</span>
        )}
      </div>

      {/* Totals */}
      <div className="flex flex-wrap items-center gap-2 px-5 pt-4">
        {TALLY.map((t) => {
          const n = records.filter((r) => r.status === t.status).length;
          return (
            <span
              key={t.status}
              className={`rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ${t.cls}`}
            >
              <span className="tabular-nums">{n}</span> {t.label}
            </span>
          );
        })}
        <span className="ml-auto text-sm text-stone-500">
          Committed{" "}
          <span className="font-display text-lg font-medium tabular-nums text-leaf-800">
            {inr(committed)}
          </span>
        </span>
      </div>

      {/* One row per invitation */}
      <ul className="mx-5 my-4 divide-y divide-white/80 overflow-hidden rounded-xl bg-white/50 ring-1 ring-white/80">
        {records.map((r) => {
          const open = remaining.includes(r.inviteId);
          return (
            <li
              key={r.inviteId}
              className={`flex items-center gap-3 px-4 py-2.5 text-sm ${open ? "opacity-50" : ""}`}
            >
              <span className="w-16 shrink-0 font-mono text-xs text-stone-400">
                {r.inviteId}
              </span>
              <span className="min-w-0 flex-1 truncate font-medium text-stone-800">
                {r.creator.name}
              </span>
              <span className="w-28 shrink-0">
                <StatusBadge status={r.status} />
              </span>
              <span
                className={`w-20 shrink-0 text-right tabular-nums ${r.negotiatedFee !== null ? "font-semibold text-stone-900" : "text-stone-300"}`}
              >
                {r.negotiatedFee !== null ? inr(r.negotiatedFee) : "—"}
              </span>
            </li>
          );
        })}
      </ul>

      {/* Exact email text */}
      <details className="group border-t border-white/70 px-5 py-3">
        <summary className="flex cursor-pointer list-none items-center gap-1.5 text-xs font-medium text-leaf-700 [&::-webkit-details-marker]:hidden">
          <span className="transition group-open:rotate-90">›</span> View email
          text
        </summary>
        <pre className="mt-3 overflow-x-auto rounded-xl bg-stone-900/[0.04] p-4 font-mono text-xs leading-6 text-stone-700">
          {text}
        </pre>
      </details>
    </section>
  );
}
