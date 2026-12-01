"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

type PollResult =
  | { skipped: string }
  | {
      checked: number;
      processed: { inviteId: string; rule: string; summary: string }[];
      alreadyProcessed: number;
      skipped: { from: string; subject: string; reason: string }[];
    };

/** Fetches new creator replies received by Resend and refreshes the page. */
export function CheckInboxButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function check() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/inbox/poll", { method: "POST" });
      const data = (await res.json()) as PollResult & { error?: { message: string } };
      if (!res.ok) setMsg(data.error?.message ?? "Could not check the inbox.");
      else if ("checked" in data) {
        setMsg(
          data.processed.length
            ? `${data.processed.length} new repl${data.processed.length === 1 ? "y" : "ies"} processed: ${data.processed.map((p) => p.inviteId).join(", ")}`
            : `No new replies (${data.checked} recent email${data.checked === 1 ? "" : "s"} checked).`,
        );
        router.refresh();
      } else setMsg(data.skipped);
    } catch {
      setMsg("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        onClick={check}
        disabled={busy}
        className="rounded-lg border border-leaf-200 bg-leaf-50 px-4 py-2 text-sm font-medium text-leaf-800 hover:bg-leaf-100 disabled:opacity-60"
      >
        {busy ? "Checking inbox…" : "Check inbox for replies"}
      </button>
      {msg && <p className="max-w-xs text-right text-xs text-stone-500">{msg}</p>}
    </div>
  );
}
