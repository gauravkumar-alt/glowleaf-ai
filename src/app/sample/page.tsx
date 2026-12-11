import Link from "next/link";
import { Conversation } from "@/components/Conversation";
import { StatusBadge } from "@/components/StatusBadge";
import { formatDuration, highestAsk, outcomeReason, RULE_LABELS } from "@/lib/domain/dashboard";
import type { InvitationRecord, InvitationStatus, RuleId } from "@/lib/domain/types";
import { inr } from "@/lib/format";
import { runSampleCampaign } from "@/lib/server/sample-run";

export const dynamic = "force-dynamic";
export const metadata = { title: "Check sample data — Glowleaf AI" };

const STATUS_COLOR: Record<string, { bar: string; hex: string; label: string }> = {
  CONFIRMED: { bar: "bg-leaf-500", hex: "#418a61", label: "Confirmed" },
  ESCALATED: { bar: "bg-amber-400", hex: "#fbbf24", label: "Escalated" },
  DECLINED: { bar: "bg-rose-400", hex: "#fb7185", label: "Declined" },
  NO_RESPONSE: { bar: "bg-stone-300", hex: "#d6d3d1", label: "No response" },
};

function Panel({ title, sub, children, className = "" }: { title: string; sub?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={`glass rounded-2xl ${className}`}>
      <div className="border-b border-white/70 px-5 py-3">
        <h2 className="text-[13px] font-semibold tracking-tight text-stone-800">{title}</h2>
        {sub && <p className="mt-0.5 text-xs text-stone-500">{sub}</p>}
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}

function Donut({ parts, total }: { parts: { key: string; n: number; hex: string }[]; total: number }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <svg viewBox="0 0 140 140" className="h-36 w-36 shrink-0 -rotate-90" role="img" aria-label="Outcome breakdown">
      <circle cx="70" cy="70" r={r} fill="none" stroke="rgba(255,255,255,0.7)" strokeWidth="18" />
      {parts
        .filter((p) => p.n > 0)
        .map((p) => {
          const len = (p.n / total) * c;
          const el = (
            <circle key={p.key} cx="70" cy="70" r={r} fill="none" stroke={p.hex} strokeWidth="18" strokeDasharray={`${Math.max(0, len - 2)} ${c}`} strokeDashoffset={-offset} />
          );
          offset += len;
          return el;
        })}
    </svg>
  );
}

/** The path one invitation took through the rules engine. */
function RulePath({ r }: { r: InvitationRecord }) {
  return (
    <span className="flex flex-wrap items-center gap-1">
      {r.decisions.map((d, i) => (
        <span key={i} className="flex items-center gap-1">
          {i > 0 && <span className="text-stone-300">→</span>}
          <span className="rounded-full border border-white/80 bg-white/60 px-2 py-0.5 text-[11px] text-stone-600">{RULE_LABELS[d.rule]}</span>
        </span>
      ))}
    </span>
  );
}

export default async function SampleDataPage() {
  const run = await runSampleCampaign();
  const { records, report, analytics: a, budget, delivery, validation: v } = run;

  const count = (s: InvitationStatus) => records.filter((r) => r.status === s).length;
  const replies = records.reduce((n, r) => n + r.messages.filter((m) => m.direction === "INBOUND").length, 0);
  const decisions = records.reduce((n, r) => n + r.decisions.length, 0);
  const creatorEmails = records.reduce((n, r) => n + r.messages.filter((m) => m.direction === "OUTBOUND" && m.audience === "CREATOR").length, 0);
  const managerEmails = delivery.sent - creatorEmails;

  const steps = [
    { name: "Upload", value: `${v.creators} creators`, detail: "Mesa template, 2 sheets" },
    { name: "Validate", value: `${v.errors} errors`, detail: `${v.invitations} invitations checked` },
    { name: "Email", value: `${creatorEmails} emails`, detail: "offers, counters, reminders" },
    { name: "AI reads", value: `${replies} replies`, detail: "intent + fee per reply" },
    { name: "Rules decide", value: `${decisions} decisions`, detail: "fixed rules, never the AI" },
    { name: "Track", value: `${a.resolved}/${a.total} resolved`, detail: "status for every invitation" },
    { name: "Report", value: `${report.emails.length} summary`, detail: `+ ${managerEmails - report.emails.length} escalation emails` },
  ];

  const parts = (["CONFIRMED", "ESCALATED", "DECLINED", "NO_RESPONSE"] as const).map((s) => ({ key: s, n: count(s), hex: STATUS_COLOR[s].hex }));

  const scaleMax = Math.ceil(Math.max(...records.map((r) => Math.max(r.creator.maxFee, highestAsk(r) ?? 0))) / 2000) * 2000;
  const pct = (n: number) => `${(n / scaleMax) * 100}%`;
  const ticks = Array.from({ length: scaleMax / 4000 + 1 }, (_, i) => i * 4000).filter((t) => t <= scaleMax);

  const ruleCounts = new Map<RuleId, number>();
  for (const r of records) for (const d of r.decisions) ruleCounts.set(d.rule, (ruleCounts.get(d.rule) ?? 0) + 1);
  const rules = [...ruleCounts.entries()].sort((x, y) => y[1] - x[1]);
  const topRule = rules[0]?.[1] ?? 1;

  const kpis = [
    { label: "Invitations", value: a.total, sub: `${a.resolved} resolved` },
    { label: "Confirmed", value: a.confirmed, sub: `${a.confirmationRate}% of invitations`, tone: "text-leaf-700" },
    { label: "Committed", value: a.committed, inr: true, sub: `of ${inr(budget.ceilingTotal)} ceiling` },
    { label: "Kept under max", value: a.keptUnderMax, inr: true, sub: "approved budget not used", tone: "text-leaf-700" },
    { label: "Escalated", value: count("ESCALATED"), sub: "sent to the manager", tone: "text-amber-700" },
    { label: "Emails delivered", value: delivery.sent, sub: `${delivery.failed} failed`, tone: "text-stone-900" },
  ];

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-leaf-700">
            Check sample data
            <span className="rounded-full bg-leaf-100 px-2 py-0.5 text-[10.5px] font-semibold normal-case tracking-normal text-leaf-800 ring-1 ring-inset ring-leaf-200">
              Sandbox · no real emails
            </span>
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-stone-900">{run.campaignName}: the whole workflow, start to finish</h1>
          <p className="mt-1 max-w-3xl text-sm text-stone-500">
            The 12-creator sample sheet was uploaded, validated, emailed and negotiated here in a private sandbox, with scripted creator replies.
            Everything below is the app&apos;s real output. Your live campaign and inbox are not touched.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <a href="/samples/glowleaf-sample-data.xlsx" download className="glass-pill rounded-full px-4 py-2 text-sm text-stone-700">
            Download the sample sheet
          </a>
          <Link href="/upload" className="btn-primary rounded-full px-4 py-2 text-sm font-medium text-white">
            Upload it yourself
          </Link>
        </div>
      </header>

      <section className="glass rounded-2xl p-4">
        <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
          {steps.map((s, i) => (
            <li key={s.name} data-reveal className="relative rounded-xl border border-white/70 bg-white/45 px-3 py-2.5">
              <p className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-stone-500">
                <span className="flex h-4 w-4 items-center justify-center rounded-full bg-leaf-600 text-[9px] text-white">✓</span>
                {i + 1}. {s.name}
              </p>
              <p className="mt-1 text-sm font-semibold text-stone-900">{s.value}</p>
              <p className="text-[11px] text-stone-500">{s.detail}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {kpis.map((k) => (
          <div key={k.label} data-reveal className="glass rounded-2xl p-4">
            <p className="text-xs text-stone-500">{k.label}</p>
            <p className={`mt-2 font-display text-3xl font-medium tabular-nums ${k.tone ?? "text-stone-900"}`}>
              <span data-count={k.value} data-format={k.inr ? "inr" : undefined}>
                {k.inr ? inr(k.value) : k.value}
              </span>
            </p>
            <p className="mt-0.5 truncate text-xs text-stone-400">{k.sub}</p>
          </div>
        ))}
      </section>

      <div className="grid gap-6 lg:grid-cols-5 [&>*]:min-w-0">
        <Panel title="Outcomes" sub={`All ${a.total} invitations resolved in ${formatDuration(a.durationMs)} of simulated time`} className="lg:col-span-2">
          <div className="flex flex-col items-center gap-5 sm:flex-row">
            <div className="relative">
              <Donut parts={parts} total={a.total} />
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="font-display text-3xl font-medium text-stone-900">{a.confirmed}</span>
                <span className="text-[11px] text-stone-500">confirmed</span>
              </div>
            </div>
            <ul className="w-full space-y-2 text-sm">
              {parts.map((p) => (
                <li key={p.key} className="flex items-center justify-between gap-3">
                  <span className="flex items-center gap-2 text-stone-600">
                    <span className={`h-2.5 w-2.5 rounded-sm ${STATUS_COLOR[p.key].bar}`} />
                    {STATUS_COLOR[p.key].label}
                  </span>
                  <span className="font-medium tabular-nums text-stone-900">{p.n}</span>
                </li>
              ))}
              <li className="border-t border-white/70 pt-2 text-xs text-stone-500">
                Not confirmed: {a.unsuccessful.map((u) => u.reason.toLowerCase()).join("; ")}.
              </li>
            </ul>
          </div>
        </Panel>

        <Panel title="Budget" sub="What the agreed fees cost against the approved limits" className="lg:col-span-3">
          <div className="space-y-4">
            {[
              { label: "Committed (agreed fees)", v: budget.committed, cls: "from-leaf-400 to-leaf-600" },
              { label: "Same creators at standard fee", v: budget.confirmedAtStandard, cls: "from-stone-300 to-stone-400" },
              { label: "Same creators at their maximum", v: budget.committed + budget.savedVsMax, cls: "from-rose-200 to-rose-300" },
            ].map((b) => (
              <div key={b.label}>
                <div className="mb-1 flex items-baseline justify-between text-sm">
                  <span className="text-stone-600">{b.label}</span>
                  <span className="font-medium tabular-nums text-stone-900">{inr(b.v)}</span>
                </div>
                <div className="h-3 overflow-hidden rounded-full bg-white/60 ring-1 ring-inset ring-stone-900/5">
                  <div data-bar className={`h-full rounded-full bg-gradient-to-r ${b.cls}`} style={{ width: `${(b.v / (budget.committed + budget.savedVsMax)) * 100}%` }} />
                </div>
              </div>
            ))}
            <p className="text-xs text-stone-500">
              Negotiation added {inr(a.premiumOverStandard)} over standard fees and kept {inr(a.keptUnderMax)} of the approved maximums unspent. No deal ever goes above a creator&apos;s maximum.
            </p>
          </div>
        </Panel>
      </div>

      <Panel title="Fees per creator" sub="Green band: standard fee to approved maximum. The dot is the agreed fee; ✕ is a request above the maximum.">
        <div className="space-y-2.5">
          <div className="hidden items-center gap-3 text-[10px] text-stone-400 sm:flex">
            <span className="w-32 shrink-0" />
            <div className="relative h-4 min-w-0 flex-1">
              {ticks.map((t) => (
                <span key={t} className="absolute -translate-x-1/2" style={{ left: pct(t) }}>
                  {t ? `₹${t / 1000}k` : "0"}
                </span>
              ))}
            </div>
            <span className="w-28 shrink-0" />
          </div>
          {records.map((r) => {
            const ask = highestAsk(r);
            const over = ask !== null && ask > r.creator.maxFee;
            return (
              <div key={r.inviteId} className="flex items-center gap-3 text-sm">
                <span className="w-24 shrink-0 truncate text-stone-700 sm:w-32" title={r.creator.name}>
                  {r.creator.name}
                </span>
                <div className="relative h-6 min-w-0 flex-1 rounded-full bg-white/50 ring-1 ring-inset ring-stone-900/5">
                  <div
                    data-bar
                    className="absolute inset-y-1.5 rounded-full bg-gradient-to-r from-leaf-200 to-leaf-300"
                    style={{ left: pct(r.creator.standardFee), width: pct(r.creator.maxFee - r.creator.standardFee) }}
                  />
                  {r.negotiatedFee !== null && (
                    <span
                      className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-leaf-700 shadow"
                      style={{ left: pct(r.negotiatedFee) }}
                      title={`Agreed ${inr(r.negotiatedFee)}`}
                    />
                  )}
                  {over && (
                    <span className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 text-xs font-bold text-rose-500" style={{ left: pct(ask!) }} title={`Asked ${inr(ask)}`}>
                      ✕
                    </span>
                  )}
                </div>
                <span className="w-20 shrink-0 text-right text-xs tabular-nums sm:w-28">
                  {r.negotiatedFee !== null ? (
                    <span className="font-medium text-leaf-800">{inr(r.negotiatedFee)}</span>
                  ) : (
                    <span className="text-stone-400">{STATUS_COLOR[r.status]?.label ?? r.status}</span>
                  )}
                </span>
              </div>
            );
          })}
        </div>
      </Panel>

      <Panel title="Rules the engine applied" sub={`${decisions} decisions across ${a.total} invitations. The AI only describes each reply; these fixed rules decide.`}>
        <ul className="grid gap-x-8 gap-y-2 md:grid-cols-2">
          {rules.map(([rule, n]) => (
            <li key={rule} className="flex items-center gap-3 text-sm">
              <span className="w-48 shrink-0 truncate text-stone-700">{RULE_LABELS[rule]}</span>
              <span className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-white/50">
                <span data-bar className="block h-full rounded-full bg-gradient-to-r from-leaf-300 to-leaf-500" style={{ width: `${(n / topRule) * 100}%` }} />
              </span>
              <span className="w-6 text-right tabular-nums text-stone-900">{n}</span>
            </li>
          ))}
        </ul>
      </Panel>

      <Panel title="Every invitation" sub="Open one to read its full email thread.">
        <ul className="-my-1 divide-y divide-white/70">
          {records.map((r) => (
            <li key={r.inviteId}>
              <details className="group py-2">
                <summary className="flex cursor-pointer list-none flex-col gap-1.5 rounded-xl px-2 py-1.5 hover:bg-white/40 md:flex-row md:items-center md:gap-4 [&::-webkit-details-marker]:hidden">
                  <span className="flex min-w-0 items-center gap-2 md:w-60 md:shrink-0">
                    <span className="text-stone-400 transition group-open:rotate-90">›</span>
                    <span className="font-mono text-xs text-stone-500">{r.inviteId}</span>
                    <span className="truncate text-sm font-medium text-stone-800">{r.creator.name}</span>
                  </span>
                  <span className="flex items-center gap-3 md:w-56 md:shrink-0">
                    <StatusBadge status={r.status} />
                    <span className="text-xs tabular-nums text-stone-500">
                      {inr(r.creator.standardFee)} → {r.negotiatedFee !== null ? <b className="text-leaf-800">{inr(r.negotiatedFee)}</b> : "–"}
                    </span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <RulePath r={r} />
                  </span>
                </summary>
                <div className="mt-2 space-y-2 px-2">
                  {outcomeReason(r) && <p className="text-xs text-stone-500">Outcome: {outcomeReason(r)}</p>}
                  <Conversation record={r} />
                </div>
              </details>
            </li>
          ))}
        </ul>
      </Panel>

      <Panel title="Creator outreach summary" sub={`Emailed once to ${report.emails[0]?.to ?? "the manager"} when every invitation was resolved`}>
        <p className="mb-2 text-xs text-stone-500">
          Subject: <span className="font-medium text-stone-700">{report.subject}</span>
        </p>
        <pre className="overflow-x-auto rounded-xl bg-white/55 p-4 font-mono text-xs leading-6 text-stone-800 ring-1 ring-white/80">{report.emails[0]?.body ?? report.lines.join("\n")}</pre>
      </Panel>
    </div>
  );
}
