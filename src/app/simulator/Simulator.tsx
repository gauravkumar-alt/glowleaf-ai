"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { StatusBadge } from "@/components/StatusBadge";
import { SIM_ACTIONS, type SimAction } from "@/lib/domain/sim-scenarios";
import type { Decision, EmailMessage, InvitationRecord } from "@/lib/domain/types";

interface View {
  campaign: { id: string; name: string } | null;
  records: InvitationRecord[];
  stats: { total: number; resolved: number; completionPct: number } | null;
}
interface StepResult {
  decision: Decision;
  emails: EmailMessage[];
  record: InvitationRecord;
}

const inr = (n: number | null | undefined) => (n == null ? "–" : `₹${n.toLocaleString("en-IN")}`);
const TERMINAL = ["CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"];

async function post<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message ?? `Request failed (${res.status})`);
  return data as T;
}

export function Simulator() {
  const [view, setView] = useState<View | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [last, setLast] = useState<StepResult | null>(null);
  const [custom, setCustom] = useState("");

  const load = useCallback(async () => {
    const res = await fetch("/api/campaigns/current", { cache: "no-store" });
    const v = (await res.json()) as View;
    setView(v);
    setSelected((s) => s ?? v.records[0]?.inviteId ?? null);
  }, []);

  useEffect(() => {
    load().catch(() => setError("Could not load the campaign."));
  }, [load]);

  const record = useMemo(() => view?.records.find((r) => r.inviteId === selected) ?? null, [view, selected]);
  const cid = view?.campaign?.id;

  async function run<T>(label: string, fn: () => Promise<T>) {
    setBusy(label);
    setError(null);
    try {
      return await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(null);
    }
  }

  async function act(action: SimAction) {
    if (!cid || !record) return;
    const res = await run(action, () => post<StepResult>(`/api/campaigns/${cid}/invitations/${record.inviteId}/simulate`, { action }));
    if (res) setLast(res);
    await load();
  }

  async function sendCustom() {
    if (!cid || !record || !custom.trim()) return;
    const res = await run("custom", () =>
      post<StepResult>(`/api/campaigns/${cid}/invitations/${record.inviteId}/reply`, { body: custom, messageId: crypto.randomUUID() }),
    );
    if (res) {
      setLast(res);
      setCustom("");
    }
    await load();
  }

  async function demo() {
    if (!cid) return;
    await run("demo", () => post(`/api/campaigns/${cid}/demo`));
    setLast(null);
    await load();
  }

  async function reset() {
    if (!confirm("Delete the simulated campaign and all simulated emails?")) return;
    await run("reset", () => post("/api/simulation/reset"));
    setLast(null);
    setSelected(null);
    await load();
  }

  async function loadSample() {
    await run("sample", async () => {
      const blob = await fetch("/samples/glowleaf-sample-campaign.xlsx").then((r) => r.blob());
      const body = new FormData();
      body.append("file", new File([blob], "glowleaf-sample-campaign.xlsx"));
      const res = await fetch("/api/campaigns", { method: "POST", body, headers: { "Idempotency-Key": crypto.randomUUID() } });
      if (!res.ok) throw new Error("Could not start the sample campaign.");
    });
    await load();
  }

  if (!view) return <p className="text-sm text-stone-500">Loading…</p>;

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight text-stone-900">Simulator</h1>
            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold tracking-wide text-amber-900">SIMULATION</span>
          </div>
          <p className="mt-1 text-sm text-stone-500">
            Play the creator. Each reply is read, the rules engine decides, and the resulting emails land in a simulated outbox.
          </p>
        </div>
        {view.campaign && (
          <div className="flex shrink-0 gap-2 whitespace-nowrap">
            <button onClick={reset} disabled={!!busy} className="rounded-lg border border-stone-200 bg-white px-3 py-2 text-sm text-stone-700 hover:bg-stone-50 disabled:opacity-50">
              Reset
            </button>
            <button onClick={demo} disabled={!!busy} className="rounded-lg bg-leaf-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-leaf-700 disabled:opacity-60">
              {busy === "demo" ? "Running…" : "Run full demo"}
            </button>
          </div>
        )}
      </header>

      {error && <p className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-800">{error}</p>}

      {!view.campaign ? (
        <section className="rounded-xl border border-dashed border-leaf-200 bg-leaf-50/50 px-6 py-12 text-center">
          <p className="text-sm font-medium text-leaf-900">No campaign running</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-stone-500">Upload a workbook and start a campaign, or load the 12-creator sample in one click.</p>
          <div className="mt-5 flex justify-center gap-2">
            <Link href="/upload" className="rounded-lg border border-stone-200 bg-white px-3 py-2 text-sm text-stone-700 hover:bg-stone-50">
              Upload workbook
            </Link>
            <button onClick={loadSample} disabled={!!busy} className="rounded-lg bg-leaf-600 px-4 py-2 text-sm font-medium text-white hover:bg-leaf-700 disabled:opacity-60">
              {busy === "sample" ? "Starting…" : "Start sample campaign"}
            </button>
          </div>
        </section>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[300px_minmax(0,1fr)]">
          {/* Invitation list */}
          <aside className="overflow-hidden rounded-xl border border-stone-200 bg-white">
            <div className="border-b border-stone-100 px-4 py-3">
              <p className="text-sm font-semibold text-stone-800">{view.campaign.name}</p>
              <p className="text-xs text-stone-500">
                {view.stats?.resolved}/{view.stats?.total} resolved · {view.stats?.completionPct}%
              </p>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-stone-100">
                <div className="h-full rounded-full bg-leaf-500 transition-all" style={{ width: `${view.stats?.completionPct ?? 0}%` }} />
              </div>
            </div>
            <ul className="max-h-[560px] divide-y divide-stone-100 overflow-y-auto">
              {view.records.map((r) => (
                <li key={r.inviteId}>
                  <button
                    onClick={() => {
                      setSelected(r.inviteId);
                      setLast(null);
                    }}
                    className={`flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left hover:bg-stone-50 ${selected === r.inviteId ? "bg-leaf-50/70" : ""}`}
                  >
                    <span className="min-w-0">
                      <span className="block font-mono text-[11px] text-stone-500">{r.inviteId}</span>
                      <span className="block truncate text-sm text-stone-900">{r.creator.name}</span>
                    </span>
                    <StatusBadge status={r.status} />
                  </button>
                </li>
              ))}
            </ul>
          </aside>

          {/* Selected invitation */}
          {record && (
            <section className="min-w-0 space-y-5">
              <div className="rounded-xl border border-stone-200 bg-white p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-mono text-xs text-stone-500">{record.inviteId}</p>
                    <p className="text-lg font-semibold text-stone-900">{record.creator.name}</p>
                    <p className="text-xs text-stone-500">
                      {record.creator.niche} · {record.creator.email}
                    </p>
                  </div>
                  <StatusBadge status={record.status} />
                </div>
                <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                  <Fee label="Standard fee" value={inr(record.creator.standardFee)} />
                  <Fee label="Max approved" value={inr(record.creator.maxFee)} />
                  <Fee label="Current offer" value={inr(record.currentOffer)} />
                  <Fee label="Agreed fee" value={inr(record.negotiatedFee)} strong={record.negotiatedFee != null} />
                </dl>
                <p className="mt-3 text-xs text-stone-500">
                  Emails sent: {record.emailsSent} · Reminder {record.remindersSent ? "used" : "available"} · Clarification{" "}
                  {record.clarificationsSent ? "used" : "available"} · Max counter {record.counteredAtMax ? "used" : "available"}
                </p>
              </div>

              <div className="rounded-xl border border-stone-200 bg-white p-5">
                <p className="text-sm font-semibold text-stone-800">Simulate the creator&apos;s next move</p>
                {TERMINAL.includes(record.status) && (
                  <p className="mt-1 text-xs text-amber-800">
                    This invitation is final. Any reply is recorded, but the agent will not email this creator again.
                  </p>
                )}
                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
                  {SIM_ACTIONS.map((a) => (
                    <button
                      key={a.action}
                      onClick={() => act(a.action)}
                      disabled={!!busy}
                      title={a.hint}
                      className="rounded-lg border border-stone-200 px-3 py-2 text-left text-sm text-stone-700 hover:border-leaf-300 hover:bg-leaf-50 disabled:opacity-50"
                    >
                      <span className="block font-medium text-stone-900">{busy === a.action ? "…" : a.label}</span>
                      <span className="block text-[11px] text-stone-500">{a.hint}</span>
                    </button>
                  ))}
                </div>
                <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                  <textarea
                    value={custom}
                    onChange={(e) => setCustom(e.target.value)}
                    rows={2}
                    placeholder="…or type any reply, e.g. “Could we do ₹14k? Happy to add an extra story.”"
                    className="min-h-[44px] flex-1 resize-y rounded-lg border border-stone-200 px-3 py-2 text-sm outline-none focus:border-leaf-400"
                  />
                  <button
                    onClick={sendCustom}
                    disabled={!!busy || !custom.trim()}
                    className="rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-800 disabled:opacity-40"
                  >
                    {busy === "custom" ? "Sending…" : "Send reply"}
                  </button>
                </div>
              </div>

              {last && last.record.inviteId === record.inviteId && <DecisionCard result={last} />}

              <Conversation record={record} />
            </section>
          )}
        </div>
      )}
    </div>
  );
}

function Fee({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="rounded-lg bg-stone-50 px-3 py-2">
      <dt className="text-[11px] text-stone-500">{label}</dt>
      <dd className={`tabular-nums ${strong ? "font-semibold text-leaf-800" : "text-stone-900"}`}>{value}</dd>
    </div>
  );
}

function DecisionCard({ result }: { result: StepResult }) {
  const reply = result.record.messages.filter((m) => m.direction === "INBOUND").at(-1);
  const interp = result.decision.event === "REPLY" ? reply?.interpretation : undefined;
  return (
    <div className="rounded-xl border border-leaf-200 bg-leaf-50/60 p-5 text-sm">
      <p className="text-xs font-semibold uppercase tracking-wider text-leaf-800">What just happened</p>
      <div className="mt-3 grid gap-4 xl:grid-cols-2">
        <div>
          <p className="text-xs text-stone-500">1 · Reply understood as</p>
          {interp ? (
            <pre className="mt-1 overflow-x-auto rounded-lg bg-white p-3 font-mono text-xs text-stone-700 ring-1 ring-stone-200">
              {JSON.stringify(interp, null, 2)}
            </pre>
          ) : (
            <p className="mt-1 text-stone-700">No reply: the follow-up wait period passed.</p>
          )}
        </div>
        <div>
          <p className="text-xs text-stone-500">2 · Rules engine decided</p>
          <p className="mt-1 font-mono text-xs text-leaf-800">{result.decision.rule}</p>
          <p className="mt-1 text-stone-800">{result.decision.summary}</p>
          <p className="mt-3 text-xs text-stone-500">3 · Emails sent</p>
          {result.emails.length ? (
            <ul className="mt-1 space-y-1">
              {result.emails.map((e) => (
                <li key={e.id} className="text-stone-800">
                  <span className="font-mono text-xs">{e.kind}</span> → {e.to}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-stone-700">None</p>
          )}
        </div>
      </div>
    </div>
  );
}

function Conversation({ record }: { record: InvitationRecord }) {
  return (
    <div className="rounded-xl border border-stone-200 bg-white">
      <p className="border-b border-stone-100 px-5 py-3 text-sm font-semibold text-stone-800">
        Email conversation <span className="font-normal text-stone-500">({record.messages.length})</span>
      </p>
      <ol className="space-y-3 p-5">
        {record.messages.map((m) => {
          const inbound = m.direction === "INBOUND";
          const manager = m.audience === "MANAGER";
          return (
            <li key={m.id} className={`flex ${inbound ? "justify-start" : "justify-end"}`}>
              <details
                open={record.messages.length <= 4 || m === record.messages.at(-1)}
                className={`w-full max-w-[90%] rounded-xl px-4 py-3 text-sm ring-1 ${
                  manager ? "bg-amber-50 ring-amber-200" : inbound ? "bg-stone-50 ring-stone-200" : "bg-leaf-50/60 ring-leaf-200"
                }`}
              >
                <summary className="cursor-pointer list-none">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-stone-900">
                      {inbound ? record.creator.name : manager ? "Glowleaf → Brand manager" : "Glowleaf"}
                      <span className="ml-2 font-mono text-[11px] text-stone-500">{m.kind}</span>
                    </span>
                    <span className="text-[11px] text-stone-500">{new Date(m.sentAt).toLocaleString("en-IN")}</span>
                  </div>
                  <p className="mt-0.5 text-xs text-stone-500">
                    {m.subject} · to {m.to}
                  </p>
                </summary>
                <pre className="mt-3 whitespace-pre-wrap font-sans text-sm leading-relaxed text-stone-800">{m.body}</pre>
                {m.interpretation && (
                  <p className="mt-2 text-xs text-stone-500">
                    Read as <span className="font-mono">{m.interpretation.intent}</span>
                    {m.interpretation.requested_fee ? ` · ₹${m.interpretation.requested_fee.toLocaleString("en-IN")}` : ""} · confidence{" "}
                    {m.interpretation.confidence}
                  </p>
                )}
              </details>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
