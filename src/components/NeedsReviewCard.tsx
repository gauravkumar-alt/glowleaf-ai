"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export interface ReviewItemView {
  id: string;
  receivedAt: string;
  from: string;
  subject: string;
  body: string;
  reason: string;
  suggestions: { campaignId: string; inviteId: string }[];
}
export interface InviteOption {
  campaignId: string;
  campaignName: string;
  inviteId: string;
  creator: string;
}

/** Emails the agent could not match safely. The manager assigns each to an invitation or dismisses it. */
export function NeedsReviewCard({
  items,
  options,
}: {
  items: ReviewItemView[];
  options: InviteOption[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [choice, setChoice] = useState<Record<string, string>>({});

  const keyOf = (o: { campaignId: string; inviteId: string }) =>
    `${o.campaignId}|${o.inviteId}`;

  async function act(item: ReviewItemView, action: "assign" | "dismiss") {
    const picked =
      choice[item.id] ??
      (item.suggestions[0] ? keyOf(item.suggestions[0]) : "");
    if (action === "assign" && !picked) {
      setError("Choose the invitation this email belongs to.");
      return;
    }
    const [campaignId, inviteId] = picked.split("|");
    setBusy(item.id);
    setError(null);
    try {
      const res = await fetch("/api/review", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          action === "assign"
            ? { action, itemId: item.id, campaignId, inviteId }
            : { action, itemId: item.id },
        ),
      });
      if (!res.ok)
        setError(
          (await res.json())?.error?.message ?? "Could not update this item.",
        );
      router.refresh();
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="glass rounded-2xl !border-amber-200">
      <div className="flex items-center justify-between gap-2 border-b border-amber-100 bg-amber-50/60 px-5 py-3">
        <h2 className="text-sm font-semibold text-amber-900">
          Needs review · {items.length}
        </h2>
        <span className="text-xs text-amber-800">
          Replies the agent could not match safely. It never guesses.
        </span>
      </div>
      {error && (
        <p className="border-b border-rose-100 bg-rose-50 px-5 py-2 text-sm text-rose-800">
          {error}
        </p>
      )}
      <ul className="divide-y divide-white/70">
        {items.map((item) => {
          const suggested = new Set(item.suggestions.map(keyOf));
          const sorted = [...options].sort(
            (a, b) =>
              Number(suggested.has(keyOf(b))) - Number(suggested.has(keyOf(a))),
          );
          return (
            <li key={item.id} className="space-y-2 px-5 py-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-sm text-stone-900">
                  <span className="font-medium">{item.from}</span> ·{" "}
                  <span className="text-stone-600">
                    {item.subject || "(no subject)"}
                  </span>
                </p>
                <span
                  className="text-xs text-stone-400"
                  suppressHydrationWarning
                >
                  {new Date(item.receivedAt).toLocaleString("en-IN")}
                </span>
              </div>
              <p className="text-xs text-amber-800">{item.reason}</p>
              <blockquote className="whitespace-pre-wrap border-l-2 border-stone-200 pl-3 text-sm text-stone-700">
                {item.body.slice(0, 500)}
              </blockquote>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Invitation this email belongs to"
                  value={
                    choice[item.id] ??
                    (item.suggestions[0] ? keyOf(item.suggestions[0]) : "")
                  }
                  onChange={(e) =>
                    setChoice({ ...choice, [item.id]: e.target.value })
                  }
                  className="min-w-0 flex-1 rounded-lg border border-white/80 bg-white/70 px-2 py-1.5 text-sm sm:flex-none"
                >
                  <option value="">Choose invitation…</option>
                  {sorted.map((o) => (
                    <option key={keyOf(o)} value={keyOf(o)}>
                      {suggested.has(keyOf(o)) ? "★ " : ""}
                      {o.inviteId} · {o.creator} · {o.campaignName}
                    </option>
                  ))}
                </select>
                <button
                  onClick={() => act(item, "assign")}
                  disabled={busy === item.id}
                  className="btn-primary rounded-full px-3 py-1.5 text-sm font-medium text-white disabled:opacity-60"
                >
                  Assign as reply
                </button>
                <button
                  onClick={() => act(item, "dismiss")}
                  disabled={busy === item.id}
                  className="rounded-lg border border-stone-200 px-3 py-1.5 text-sm text-stone-700 hover:bg-stone-50 disabled:opacity-60"
                >
                  Dismiss
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
