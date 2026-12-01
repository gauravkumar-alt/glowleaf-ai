"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import type { Creator, Invitation } from "@/lib/domain/types";
import type { ValidationIssue } from "@/lib/domain/workbook";

interface ValidateResponse {
  valid: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  summary?: { creators: number; invitations: number };
  creators?: Creator[];
  invitations?: Invitation[];
}

const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;

export function UploadWorkbook({ liveEmail = false }: { liveEmail?: boolean }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [result, setResult] = useState<ValidateResponse | null>(null);
  const [startKey, setStartKey] = useState<string>("");
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [adminPassword, setAdminPassword] = useState("");
  const router = useRouter();

  /** Sends the same file again to /api/campaigns; the server re-validates before any email goes out. */
  async function start() {
    if (!file || starting) return;
    setStarting(true);
    setStartError(null);
    try {
      const body = new FormData();
      body.append("file", file);
      // Same key on every retry of this click, so a double-click or network retry can't start twice.
      const res = await fetch("/api/campaigns", { method: "POST", body, headers: { "Idempotency-Key": startKey, ...(liveEmail ? { "x-admin-password": adminPassword } : {}) } });
      const data = await res.json();
      if (!res.ok) {
        setStartError(data?.error?.message ?? "Could not start the campaign.");
        if (data?.validation) setResult({ valid: false, errors: data.validation.errors, warnings: data.validation.warnings });
        return;
      }
      router.push("/simulator");
      router.refresh();
    } catch {
      setStartError("Could not reach the server. It is safe to try again.");
    } finally {
      setStarting(false);
    }
  }

  async function check(f: File) {
    setFile(f);
    setResult(null);
    setBusy(true);
    try {
      const body = new FormData();
      body.append("file", f);
      const res = await fetch("/api/workbook/validate", { method: "POST", body });
      setResult((await res.json()) as ValidateResponse);
      setStartKey(crypto.randomUUID());
      setStartError(null);
    } catch {
      setResult({ valid: false, errors: [{ code: "UNREADABLE_FILE", message: "Could not reach the server. Please try again." }], warnings: [] });
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    setFile(null);
    setResult(null);
    if (inputRef.current) inputRef.current.value = "";
  }

  return (
    <div className="space-y-6">
      {/* Drop zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          const f = e.dataTransfer.files?.[0];
          if (f) check(f);
        }}
        className={`rounded-xl border-2 border-dashed bg-white px-6 py-10 text-center transition ${
          dragging ? "border-leaf-400 bg-leaf-50" : "border-stone-200"
        }`}
      >
        <svg viewBox="0 0 24 24" className="mx-auto h-9 w-9 text-leaf-500" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
          <path d="M12 16V4m0 0-4 4m4-4 4 4M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <p className="mt-3 text-sm text-stone-700">
          Drag your workbook here, or{" "}
          <button type="button" onClick={() => inputRef.current?.click()} className="font-medium text-leaf-700 underline-offset-2 hover:underline">
            choose a file
          </button>
        </p>
        <p className="mt-1 text-xs text-stone-500">.xlsx with two sheets: Creators and Invitations · max 5 MB</p>
        <input
          ref={inputRef}
          type="file"
          accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) check(f);
          }}
        />
        <div className="mt-5 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs">
          <a href="/samples/glowleaf-sample-campaign.xlsx" download className="text-leaf-700 hover:underline">
            Download sample workbook
          </a>
          <span className="text-stone-300">·</span>
          <a href="/samples/glowleaf-invalid-example.xlsx" download className="text-stone-500 hover:underline">
            Download a broken example
          </a>
        </div>
      </div>

      {busy && (
        <div className="flex items-center gap-3 rounded-xl border border-stone-200 bg-white px-5 py-4 text-sm text-stone-600">
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-leaf-200 border-t-leaf-600" />
          Validating {file?.name}…
        </div>
      )}

      {result && !result.valid && <ErrorPanel fileName={file?.name} result={result} onReset={reset} />}
      {result && result.valid && (
        <ValidPanel
          fileName={file?.name}
          result={result}
          onReset={reset}
          onStart={start}
          starting={starting}
          startError={startError}
          liveEmail={liveEmail}
          adminPassword={adminPassword}
          setAdminPassword={setAdminPassword}
        />
      )}
    </div>
  );
}

function IssueLocation({ i }: { i: ValidationIssue }) {
  const parts = [i.sheet, i.row ? `Row ${i.row}` : null, i.column].filter(Boolean);
  if (!parts.length) return null;
  return (
    <div className="flex flex-wrap gap-1">
      {parts.map((p) => (
        <span key={p} className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-[11px] text-stone-600">
          {p}
        </span>
      ))}
    </div>
  );
}

function ErrorPanel({ fileName, result, onReset }: { fileName?: string; result: ValidateResponse; onReset: () => void }) {
  const n = result.errors.length;
  return (
    <section className="overflow-hidden rounded-xl border border-rose-200 bg-white">
      <div className="flex flex-col gap-3 border-b border-rose-100 bg-rose-50 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm font-semibold text-rose-900">
            {n} problem{n === 1 ? "" : "s"} found{fileName ? ` in ${fileName}` : ""}
          </p>
          <p className="text-xs text-rose-800/80">No emails have been sent. Fix the workbook and upload it again.</p>
        </div>
        <button onClick={onReset} className="rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-sm font-medium text-rose-800 hover:bg-rose-100">
          Upload corrected file
        </button>
      </div>
      <ul className="divide-y divide-stone-100">
        {result.errors.map((e, idx) => (
          <li key={idx} className="flex flex-col gap-1.5 px-5 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
            <p className="text-sm text-stone-800">{e.message}</p>
            <IssueLocation i={e} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function ValidPanel({
  fileName,
  result,
  onReset,
  onStart,
  starting,
  startError,
  liveEmail,
  adminPassword,
  setAdminPassword,
}: {
  fileName?: string;
  result: ValidateResponse;
  onReset: () => void;
  onStart: () => void;
  starting: boolean;
  startError: string | null;
  liveEmail: boolean;
  adminPassword: string;
  setAdminPassword: (v: string) => void;
}) {
  const creators = result.creators ?? [];
  const invitations = result.invitations ?? [];
  const byId = new Map(creators.map((c) => [c.creatorId, c]));
  const campaigns = [...new Set(invitations.map((i) => i.campaign))];
  const budgetStd = invitations.reduce((s, i) => s + (byId.get(i.creatorId)?.standardFee ?? 0), 0);
  const budgetMax = invitations.reduce((s, i) => s + (byId.get(i.creatorId)?.maxFee ?? 0), 0);

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-leaf-200 bg-white">
        <div className="flex flex-col gap-4 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-6 w-6 items-center justify-center rounded-full bg-leaf-100 text-leaf-700">
              <svg viewBox="0 0 20 20" className="h-4 w-4" fill="currentColor" aria-hidden>
                <path fillRule="evenodd" d="M16.7 5.3a1 1 0 0 1 0 1.4l-8 8a1 1 0 0 1-1.4 0l-4-4a1 1 0 1 1 1.4-1.4L8 12.6l7.3-7.3a1 1 0 0 1 1.4 0Z" />
              </svg>
            </span>
            <div>
              <p className="text-sm font-semibold text-leaf-900">Workbook is valid{fileName ? ` — ${fileName}` : ""}</p>
              <p className="text-xs text-stone-500">
                {creators.length} creators · {invitations.length} invitations · {campaigns.join(", ")}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {liveEmail && (
              <input
                type="password"
                value={adminPassword}
                onChange={(e) => setAdminPassword(e.target.value)}
                placeholder="Admin password"
                aria-label="Admin password (required to send real emails)"
                autoComplete="current-password"
                className="w-40 rounded-lg border border-stone-200 px-3 py-2 text-sm outline-none focus:border-leaf-400"
              />
            )}
            <button onClick={onReset} className="rounded-lg border border-stone-200 px-3 py-2 text-sm text-stone-700 hover:bg-stone-50">
              Replace file
            </button>
            <button
              onClick={onStart}
              disabled={starting || (liveEmail && !adminPassword)}
              className="rounded-lg bg-leaf-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-leaf-700 disabled:cursor-wait disabled:opacity-60"
            >
              {starting ? "Starting…" : `${liveEmail ? "Send" : "Start campaign ·"} ${result.invitations?.length ?? 0} ${liveEmail ? "real emails" : "offers"}`}
            </button>
          </div>
        </div>
        {startError && <p className="border-t border-rose-100 bg-rose-50 px-5 py-2 text-sm text-rose-800">{startError}</p>}
        {result.warnings.length > 0 && (
          <ul className="border-t border-amber-100 bg-amber-50/60 px-5 py-3 text-sm text-amber-900">
            {result.warnings.map((w, i) => (
              <li key={i}>⚠ {w.message}</li>
            ))}
          </ul>
        )}
        <div className="grid grid-cols-2 border-t border-stone-100 sm:grid-cols-4">
          <Stat label="Invitations" value={String(invitations.length)} />
          <Stat label="Creators" value={String(creators.length)} />
          <Stat label="Budget at standard fees" value={inr(budgetStd)} />
          <Stat label="Budget ceiling (max fees)" value={inr(budgetMax)} />
        </div>
      </section>

      <section className="overflow-hidden rounded-xl border border-stone-200 bg-white">
        <h2 className="border-b border-stone-100 px-5 py-3 text-sm font-semibold text-stone-800">Invitations preview</h2>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="bg-stone-50 text-left text-xs text-stone-500">
              <tr>
                {["Invite", "Creator", "Niche", "Deliverables", "Deadline", "Standard fee", "Max fee"].map((h) => (
                  <th key={h} className="px-5 py-2 font-medium">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {invitations.map((i) => {
                const c = byId.get(i.creatorId);
                return (
                  <tr key={i.inviteId} className="text-stone-700">
                    <td className="whitespace-nowrap px-5 py-2.5 font-mono text-xs text-stone-900">{i.inviteId}</td>
                    <td className="px-5 py-2.5">
                      <p className="text-stone-900">{c?.name}</p>
                      <p className="text-xs text-stone-500">{c?.email}</p>
                    </td>
                    <td className="px-5 py-2.5">{c?.niche}</td>
                    <td className="px-5 py-2.5">{i.deliverables}</td>
                    <td className="whitespace-nowrap px-5 py-2.5 tabular-nums">{i.postingDeadline}</td>
                    <td className="whitespace-nowrap px-5 py-2.5 tabular-nums">{c ? inr(c.standardFee) : "–"}</td>
                    <td className="whitespace-nowrap px-5 py-2.5 tabular-nums">{c ? inr(c.maxFee) : "–"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="border-stone-100 px-5 py-3 [&:not(:first-child)]:border-l">
      <p className="text-xs text-stone-500">{label}</p>
      <p className="mt-1 text-lg font-semibold tabular-nums text-stone-900">{value}</p>
    </div>
  );
}
