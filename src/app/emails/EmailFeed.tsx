"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { FAILURE_LABEL, kindLabel, type EmailActivity } from "@/lib/email-activity";
import { dateTime, relativeTime } from "@/lib/format";

const KIND_TONE: Record<string, string> = {
  INITIAL_OFFER: "bg-sky-50 text-sky-800 ring-sky-200",
  COUNTER_AT_MAX: "bg-violet-50 text-violet-800 ring-violet-200",
  CONFIRMATION: "bg-leaf-50 text-leaf-800 ring-leaf-200",
  CLARIFICATION: "bg-stone-100 text-stone-700 ring-stone-200",
  REMINDER: "bg-stone-100 text-stone-700 ring-stone-200",
  DECLINE: "bg-rose-50 text-rose-800 ring-rose-200",
  ESCALATION_HOLD: "bg-amber-50 text-amber-800 ring-amber-200",
  ESCALATION: "bg-amber-50 text-amber-800 ring-amber-200",
  SUMMARY: "bg-leaf-50 text-leaf-800 ring-leaf-200",
  CREATOR_REPLY: "bg-white text-stone-700 ring-stone-300",
};

function Status({ e }: { e: EmailActivity }) {
  if (e.status === "RECEIVED")
    return <span className="text-xs font-medium text-sky-700">Received{e.intent ? ` · read as ${e.intent}` : ""}</span>;
  if (e.status === "SENT")
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-leaf-700">
        <span className="h-1.5 w-1.5 rounded-full bg-leaf-500" /> Sent
      </span>
    );
  if (e.status === "SENDING") return <span className="text-xs font-medium text-stone-500">Sending…</span>;
  return <span className="text-xs font-medium text-rose-700">{FAILURE_LABEL[e.failure ?? "ERROR"] ?? "Failed"}</span>;
}

type Totals = { sent: number; received: number; failed: number };

export function EmailFeed({ initial, initialTotals }: { initial: EmailActivity[]; initialTotals: Totals }) {
  const [emails, setEmails] = useState(initial);
  const [totals, setTotals] = useState(initialTotals);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(async () => {
      setNow(Date.now());
      try {
        const res = await fetch("/api/emails", { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          setEmails(data.emails);
          if (data.totals) setTotals(data.totals);
        }
      } catch {
        /* keep the last list */
      }
    }, 5000);
    return () => clearInterval(t);
  }, []);

  const { sent, received, failed } = totals ?? {
    sent: emails.filter((e) => e.status === "SENT").length,
    received: emails.filter((e) => e.status === "RECEIVED").length,
    failed: emails.filter((e) => e.status === "FAILED").length,
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-3">
        {[
          ["Sent", sent, "text-leaf-700"],
          ["Replies received", received, "text-sky-700"],
          ["Not sent", failed, failed ? "text-rose-700" : "text-stone-900"],
        ].map(([label, n, cls]) => (
          <div key={label as string} className="glass rounded-2xl p-4">
            <p className="text-xs text-stone-500">{label}</p>
            <p className={`mt-1 font-display text-3xl font-medium tabular-nums ${cls}`}>{n}</p>
          </div>
        ))}
      </div>

      <section className="glass overflow-hidden rounded-2xl">
        <div className="flex items-center justify-between border-b border-white/70 px-5 py-3">
          <h2 className="text-[13px] font-semibold text-stone-800">All emails</h2>
          <span className="flex items-center gap-1.5 text-xs text-stone-500">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-leaf-400 opacity-70 motion-reduce:hidden" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-leaf-500" />
            </span>
            Live
          </span>
        </div>
        {emails.length === 0 ? (
          <p className="px-5 py-12 text-center text-sm text-stone-500">No emails yet. Start a campaign to see them here.</p>
        ) : (
          <ul className="divide-y divide-white/70">
            {emails.map((e) => (
              <li key={e.id} className="flex flex-col gap-1.5 px-5 py-3 md:flex-row md:items-center md:gap-4">
                <span className="flex w-40 shrink-0 items-center gap-2">
                  <span className={`text-base ${e.direction === "INBOUND" ? "text-sky-600" : "text-leaf-600"}`} aria-hidden>
                    {e.direction === "INBOUND" ? "↙" : "↗"}
                  </span>
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${KIND_TONE[e.kind] ?? KIND_TONE.CREATOR_REPLY}`}>
                    {kindLabel(e.kind)}
                  </span>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-stone-900">
                    <span className="text-stone-500">{e.direction === "INBOUND" ? "From " : "To "}</span>
                    <span className="font-medium">{e.toName}</span> <span className="text-stone-500">&lt;{e.to}&gt;</span>
                  </span>
                  <span className="block truncate text-xs text-stone-500">
                    <Link href={`/tracker/${e.inviteId}?campaign=${encodeURIComponent(e.campaignId)}`} className="font-mono hover:text-leaf-700">
                      {e.inviteId}
                    </Link>{" "}
                    · {e.subject}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-3 md:w-56 md:justify-end">
                  <span className="text-right">
                    <Status e={e} />
                    {e.viaTestInbox && <span className="block text-[11px] text-stone-400">via test inbox</span>}
                  </span>
                  <span className="w-20 text-right text-xs text-stone-400" title={dateTime(e.at)}>
                    {relativeTime(e.at, now)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
