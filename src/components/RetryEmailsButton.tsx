"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

/** Re-sends failed emails for a campaign (opt-out-suppressed emails are never re-sent). */
export function RetryEmailsButton({ campaignId }: { campaignId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function retry() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(
        `/api/campaigns/${encodeURIComponent(campaignId)}/outbox/retry`,
        { method: "POST" },
      );
      const data = await res.json();
      if (!res.ok) setMsg(data?.error?.message ?? "Could not retry.");
      else setMsg(`${data.sent} sent, ${data.failed} still failing.`);
      router.refresh();
    } catch {
      setMsg("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="flex items-center gap-2">
      {msg && <span className="text-xs text-stone-500">{msg}</span>}
      <button
        onClick={retry}
        disabled={busy}
        className="glass-pill rounded-full !border-rose-200 px-3 py-1.5 text-xs font-medium text-rose-800 hover:bg-rose-50 disabled:opacity-60"
      >
        {busy ? "Retrying…" : "Retry failed emails"}
      </button>
    </span>
  );
}
