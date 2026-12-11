"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { STATUS_LABEL, StatusBadge } from "@/components/StatusBadge";
import { filterAndSort, type SortKey } from "@/lib/domain/dashboard";
import {
  INVITATION_STATUSES,
  type InvitationRecord,
  type InvitationStatus,
} from "@/lib/domain/types";
import { inr, relativeTime, activityText } from "@/lib/format";

const COLUMNS: { key: SortKey; label: string; align?: "right" }[] = [
  { key: "inviteId", label: "Invitation" },
  { key: "creator", label: "Creator" },
  { key: "campaign", label: "Campaign" },
  { key: "standardFee", label: "Standard fee", align: "right" },
  { key: "negotiatedFee", label: "Negotiated fee", align: "right" },
  { key: "status", label: "Status" },
  { key: "updatedAt", label: "Last activity" },
];

export function TrackerTable({
  records,
  initialStatus,
  initialQuery,
}: {
  records: InvitationRecord[];
  initialStatus: InvitationStatus | "ALL";
  initialQuery: string;
}) {
  const router = useRouter();
  const [query, setQuery] = useState(initialQuery);
  const [status, setStatus] = useState<InvitationStatus | "ALL">(initialStatus);
  const [sort, setSort] = useState<SortKey>("inviteId");
  const [dir, setDir] = useState<"asc" | "desc">("asc");

  const rows = useMemo(
    () => filterAndSort(records, { query, status, sort, dir }),
    [records, query, status, sort, dir],
  );
  const counts = useMemo(() => {
    const c: Record<string, number> = { ALL: records.length };
    for (const s of INVITATION_STATUSES)
      c[s] = records.filter((r) => r.status === s).length;
    return c;
  }, [records]);

  function toggleSort(k: SortKey) {
    if (k === sort) setDir(dir === "asc" ? "desc" : "asc");
    else {
      setSort(k);
      setDir(k === "updatedAt" ? "desc" : "asc");
    }
  }

  const tabs: (InvitationStatus | "ALL")[] = ["ALL", ...INVITATION_STATUSES];

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div
          className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          role="tablist"
          aria-label="Filter by status"
        >
          {tabs.map((t) => (
            <button
              key={t}
              role="tab"
              aria-selected={status === t}
              onClick={() => setStatus(t)}
              className={`whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-medium transition ${
                status === t
                  ? "btn-primary text-white"
                  : "bg-white/55 text-stone-600 ring-1 ring-white/80 backdrop-blur hover:bg-white/85"
              }`}
            >
              {t === "ALL" ? "All" : STATUS_LABEL[t]}{" "}
              <span
                className={status === t ? "text-leaf-100" : "text-stone-400"}
              >
                {counts[t]}
              </span>
            </button>
          ))}
        </div>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search creator, email, ID, niche…"
          className="w-full rounded-full border border-white/80 bg-white/60 px-4 py-2 text-sm outline-none backdrop-blur focus:border-leaf-400 lg:w-72"
        />
      </div>

      {/* Desktop / tablet table */}
      <div className="hidden overflow-hidden glass rounded-2xl md:block">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-sm">
            <thead className="border-b border-white/70 bg-stone-50/70 text-xs text-stone-500">
              <tr>
                {COLUMNS.map((c) => (
                  <th
                    key={c.key}
                    className={`px-4 py-2.5 font-medium ${c.align === "right" ? "text-right" : "text-left"}`}
                  >
                    <button
                      onClick={() => toggleSort(c.key)}
                      className="inline-flex items-center gap-1 hover:text-stone-800"
                    >
                      {c.label}
                      <span
                        className={`text-[10px] ${sort === c.key ? "text-leaf-700" : "text-transparent"}`}
                      >
                        {dir === "asc" ? "▲" : "▼"}
                      </span>
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-white/70">
              {rows.map((r) => (
                <tr
                  key={r.inviteId}
                  onClick={() => router.push(`/tracker/${r.inviteId}`)}
                  className="cursor-pointer text-stone-700 hover:bg-leaf-50/40"
                >
                  <td className="whitespace-nowrap px-4 py-3">
                    <Link
                      href={`/tracker/${r.inviteId}`}
                      onClick={(e) => e.stopPropagation()}
                      className="font-mono text-xs font-medium text-stone-900 hover:text-leaf-700"
                    >
                      {r.inviteId}
                    </Link>
                  </td>
                  <td className="px-4 py-3">
                    <p className="whitespace-nowrap text-stone-900">
                      {r.creator.name}
                    </p>
                    <p className="whitespace-nowrap text-xs text-stone-500">
                      {r.creator.niche}
                    </p>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3">
                    {r.invitation.campaign}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">
                    {inr(r.creator.standardFee)}
                  </td>
                  <td
                    className={`whitespace-nowrap px-4 py-3 text-right tabular-nums ${r.negotiatedFee != null ? "font-medium text-leaf-800" : "text-stone-400"}`}
                  >
                    {inr(r.negotiatedFee)}
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={r.status} />
                  </td>
                  <td className="max-w-[260px] px-4 py-3">
                    <p
                      className="truncate text-stone-700"
                      title={activityText(r.lastActivity)}
                    >
                      {activityText(r.lastActivity)}
                    </p>
                    <p
                      className="text-xs text-stone-400"
                      suppressHydrationWarning
                    >
                      {relativeTime(r.updatedAt)}
                    </p>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {rows.length === 0 && (
          <p className="px-4 py-10 text-center text-sm text-stone-500">
            No invitations match.
          </p>
        )}
      </div>

      {/* Mobile cards */}
      <ul className="space-y-2 md:hidden">
        {rows.map((r) => (
          <li key={r.inviteId}>
            <Link
              href={`/tracker/${r.inviteId}`}
              className="block glass rounded-2xl p-4 active:bg-stone-50"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-mono text-xs text-stone-500">
                    {r.inviteId}
                  </p>
                  <p className="truncate font-medium text-stone-900">
                    {r.creator.name}
                  </p>
                </div>
                <StatusBadge status={r.status} />
              </div>
              <div className="mt-2 flex justify-between text-xs text-stone-500">
                <span>Standard {inr(r.creator.standardFee)}</span>
                <span
                  className={
                    r.negotiatedFee != null ? "font-medium text-leaf-800" : ""
                  }
                >
                  Agreed {inr(r.negotiatedFee)}
                </span>
              </div>
              <p className="mt-1 truncate text-xs text-stone-500">
                {activityText(r.lastActivity)}
              </p>
            </Link>
          </li>
        ))}
        {rows.length === 0 && (
          <li className="py-10 text-center text-sm text-stone-500">
            No invitations match.
          </li>
        )}
      </ul>
    </div>
  );
}
