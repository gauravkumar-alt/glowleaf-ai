"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

type Outcome = "APPROVED" | "REJECTED" | "OTHER";

/**
 * Lets the brand manager record what they decided about an escalation.
 * Informational only: the agent sends nothing and the invitation stays ESCALATED.
 */
export function EscalationDecisionForm({
  campaignId,
  inviteId,
  maxFee,
  existing,
}: {
  campaignId: string;
  inviteId: string;
  maxFee: number;
  existing?: {
    outcome: Outcome;
    note: string;
    agreedFee: number | null;
  } | null;
}) {
  const router = useRouter();
  const [outcome, setOutcome] = useState<Outcome>(
    existing?.outcome ?? "APPROVED",
  );
  const [fee, setFee] = useState(
    existing?.agreedFee ? String(existing.agreedFee) : "",
  );
  const [note, setNote] = useState(existing?.note ?? "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const feeNum = fee.trim() ? Number(fee.replace(/[₹,\s]/g, "")) : null;
  const feeInvalid =
    fee.trim() !== "" && (!Number.isFinite(feeNum) || (feeNum ?? 0) <= 0);

  async function save() {
    if (feeInvalid) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(
        `/api/campaigns/${encodeURIComponent(campaignId)}/invitations/${encodeURIComponent(inviteId)}/decision`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            outcome,
            note,
            agreedFee: outcome === "APPROVED" ? feeNum : null,
          }),
        },
      );
      const data = await res.json();
      setMsg(
        res.ok
          ? { ok: true, text: "Decision saved. No email was sent." }
          : { ok: false, text: data?.error?.message ?? "Could not save." },
      );
      if (res.ok) router.refresh();
    } catch {
      setMsg({ ok: false, text: "Could not reach the server." });
    } finally {
      setBusy(false);
    }
  }

  const options: { v: Outcome; label: string }[] = [
    { v: "APPROVED", label: "Approved the terms" },
    { v: "REJECTED", label: "Rejected the terms" },
    { v: "OTHER", label: "Other / still discussing" },
  ];

  return (
    <div className="mt-4 rounded-xl border border-amber-200 bg-white/70 p-4">
      <p className="text-sm font-medium text-stone-900">
        {existing ? "Update your decision" : "Record your decision"}
      </p>
      <p className="mt-0.5 text-xs text-stone-500">
        For your team&apos;s records. The agent will not email the creator or
        change this invitation&apos;s status.
      </p>
      <div
        className="mt-3 flex flex-wrap gap-2"
        role="radiogroup"
        aria-label="Decision"
      >
        {options.map((o) => (
          <button
            key={o.v}
            type="button"
            role="radio"
            aria-checked={outcome === o.v}
            onClick={() => setOutcome(o.v)}
            className={`rounded-full px-3 py-1.5 text-xs font-medium ring-1 ring-inset ${
              outcome === o.v
                ? "btn-primary text-white ring-transparent"
                : "bg-white/55 text-stone-700 ring-white/80 hover:bg-white/85"
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
      {outcome === "APPROVED" && (
        <label className="mt-3 block text-xs text-stone-600">
          Agreed fee (optional)
          <input
            value={fee}
            onChange={(e) => setFee(e.target.value)}
            inputMode="numeric"
            placeholder="e.g. 15000"
            className={`mt-1 block w-40 rounded-lg border px-3 py-1.5 text-sm outline-none focus:border-leaf-400 ${feeInvalid ? "border-rose-300" : "border-stone-200"}`}
          />
          {feeNum !== null && !feeInvalid && feeNum > maxFee && (
            <span className="mt-1 block text-amber-800">
              Above the approved maximum of ₹{maxFee.toLocaleString("en-IN")};
              that&apos;s your call to make.
            </span>
          )}
          {feeInvalid && (
            <span className="mt-1 block text-rose-700">
              Enter a positive amount.
            </span>
          )}
        </label>
      )}
      <label className="mt-3 block text-xs text-stone-600">
        Note
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value.slice(0, 2000))}
          rows={2}
          placeholder="e.g. Agreed 30-day exclusivity for ₹16,000; contract sent."
          className="mt-1 block w-full rounded-lg border border-stone-200 px-3 py-2 text-sm outline-none focus:border-leaf-400"
        />
      </label>
      <div className="mt-3 flex items-center gap-3">
        <button
          onClick={save}
          disabled={busy || feeInvalid}
          className="btn-primary rounded-full px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
        >
          {busy ? "Saving…" : "Save decision"}
        </button>
        {msg && (
          <span
            className={`text-xs ${msg.ok ? "text-leaf-700" : "text-rose-700"}`}
          >
            {msg.text}
          </span>
        )}
      </div>
    </div>
  );
}
