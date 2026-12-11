import Link from "next/link";
import { StatusBadge } from "@/components/StatusBadge";
import {
  budgetSummary,
  campaignAnalytics,
  deliveryStats,
  formatDuration,
  recentActivity,
  RULE_LABELS,
} from "@/lib/domain/dashboard";
import { RetryEmailsButton } from "@/components/RetryEmailsButton";
import {
  NeedsReviewCard,
  type InviteOption,
} from "@/components/NeedsReviewCard";
import type { InvitationStatus } from "@/lib/domain/types";
import { inr, relativeTime } from "@/lib/format";
import { CheckInboxButton } from "@/components/CheckInboxButton";
import { loadConfig } from "@/lib/config";
import { getService } from "@/lib/server/container";

export const dynamic = "force-dynamic";

function Card({
  title,
  action,
  children,
  className = "",
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`glass rounded-2xl ${className}`}>
      <div className="flex items-center justify-between gap-2 border-b border-white/70 px-5 py-3">
        <h2 className="text-[13px] font-semibold tracking-tight text-stone-800">
          {title}
        </h2>
        {action}
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}

export default async function OverviewPage() {
  // A brand-new install shows the finished sample campaign, so the agent is never empty (no email is sent).
  let view = await getService().getCampaignView();
  if (!view) {
    await getService()
      .loadSampleCampaign()
      .catch(() => null);
    view = await getService().getCampaignView();
  }

  if (!view) {
    return (
      <div className="space-y-8">
        <header>
          <h1 className="text-2xl font-semibold tracking-tight text-stone-900">
            Overview
          </h1>
          <p className="mt-1 text-sm text-stone-500">
            Creator outreach and negotiation across your active campaign.
          </p>
        </header>
        <section className="glass rounded-2xl border-dashed !border-leaf-300/70 px-6 py-16 text-center">
          <p className="text-base font-medium text-leaf-900">No campaign yet</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-stone-500">
            Upload a workbook with a Creators sheet and an Invitations sheet. It
            is validated before any email goes out.
          </p>
          <div className="mt-6 flex justify-center gap-2">
            <Link
              href="/upload"
              className="btn-primary rounded-full px-4 py-2 text-sm font-medium text-white"
            >
              Upload campaign
            </Link>
            <Link
              href="/sample"
              className="glass-pill rounded-full px-4 py-2 text-sm text-stone-700"
            >
              Check sample data
            </Link>
            <Link
              href="/simulator"
              className="glass-pill rounded-full px-4 py-2 text-sm text-stone-700"
            >
              Try the simulator
            </Link>
          </div>
        </section>
      </div>
    );
  }

  const { campaign, records, stats: s } = view;
  const report = (await getService().getReport(campaign.id))!;
  const reviewItems = await getService().listReviewItems();
  const reviewOptions: InviteOption[] = [];
  if (reviewItems.length) {
    const ids = [
      ...new Set([
        campaign.id,
        ...reviewItems.flatMap((i) => i.suggestions.map((s) => s.campaignId)),
      ]),
    ];
    for (const id of ids) {
      const v = await getService().getCampaignView(id);
      if (v)
        for (const r of v.records)
          reviewOptions.push({
            campaignId: id,
            campaignName: v.campaign.name,
            inviteId: r.inviteId,
            creator: r.creator.name,
          });
    }
  }
  const delivery = deliveryStats(
    (await getService().listOutbox(campaign.id)).map((o) => ({
      key: o.key,
      inviteId: o.inviteId,
      kind: o.email.kind,
      to: o.email.to,
      status: o.status,
      failureKind: o.failureKind,
      lastError: o.lastError,
    })),
  );
  const budget = budgetSummary(records);
  const analytics = campaignAnalytics(
    records,
    campaign,
    new Date().toISOString(),
  );
  const activity = recentActivity(records, 8);
  const now = Date.now();
  // Undecided escalations first, then decided ones.
  const attention = records
    .filter((r) => r.status === "ESCALATED")
    .sort(
      (a, b) =>
        Number(Boolean(a.escalationDecision)) -
        Number(Boolean(b.escalationDecision)),
    );
  const inFlight = records.filter((r) => r.status === "NEGOTIATING");

  const kpis: {
    label: string;
    value: string;
    count?: number;
    pct?: boolean;
    status?: InvitationStatus;
    tone?: string;
    sub?: string;
  }[] = [
    {
      label: "Total invitations",
      value: String(s.total),
      count: s.total,
      sub: `${s.pending + s.negotiating} open`,
    },
    {
      label: "Confirmed",
      value: String(s.confirmed),
      count: s.confirmed,
      status: "CONFIRMED",
      tone: "text-leaf-700",
      sub: inr(s.committedSpend),
    },
    {
      label: "Declined",
      value: String(s.declined),
      count: s.declined,
      status: "DECLINED",
      tone: "text-rose-700",
    },
    {
      label: "No response",
      value: String(s.noResponse),
      count: s.noResponse,
      status: "NO_RESPONSE",
      tone: "text-stone-600",
    },
    {
      label: "Escalations",
      value: String(s.escalated),
      count: s.escalated,
      status: "ESCALATED",
      tone: "text-amber-700",
      sub: s.escalated
        ? `${records.filter((r) => r.status === "ESCALATED" && !r.escalationDecision).length} awaiting decision`
        : undefined,
    },
    {
      label: "Completion",
      value: `${s.completionPct}%`,
      count: s.completionPct,
      pct: true,
      sub: `${s.resolved} of ${s.total} resolved`,
    },
  ];

  const segments: [InvitationStatus, number, string][] = [
    ["CONFIRMED", s.confirmed, "bg-leaf-500"],
    ["ESCALATED", s.escalated, "bg-amber-400"],
    ["DECLINED", s.declined, "bg-rose-400"],
    ["NO_RESPONSE", s.noResponse, "bg-stone-300"],
    ["NEGOTIATING", s.negotiating, "bg-sky-400"],
    ["PENDING", s.pending, "bg-stone-200"],
  ];

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wider text-leaf-700">
            Overview
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-stone-900">
            {campaign.name}
          </h1>
          <p className="mt-1 text-sm text-stone-500">
            Started {relativeTime(campaign.createdAt, now)} ·{" "}
            {campaign.managerEmails.join(", ")}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-start gap-2">
          {loadConfig().email.mode === "live" && <CheckInboxButton />}
          <Link
            href="/sample"
            className="glass-pill rounded-full px-4 py-2 text-sm text-stone-700"
          >
            Check sample data
          </Link>
          <Link
            href="/upload"
            className="btn-primary rounded-full px-4 py-2 text-sm font-medium text-white"
          >
            New campaign
          </Link>
        </div>
      </header>

      {reviewItems.length > 0 && (
        <NeedsReviewCard items={reviewItems} options={reviewOptions} />
      )}

      <section className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {kpis.map((k) => {
          const body = (
            <>
              <p className="text-xs text-stone-500">{k.label}</p>
              <p
                className={`mt-2 font-display text-3xl font-medium tabular-nums ${k.tone ?? "text-stone-900"}`}
              >
                <span
                  data-count={k.count}
                  data-format={k.pct ? "pct" : undefined}
                >
                  {k.value}
                </span>
              </p>
              <p className="mt-0.5 h-4 truncate text-xs text-stone-400">
                {k.sub ?? ""}
              </p>
            </>
          );
          return k.status ? (
            <Link
              key={k.label}
              href={`/tracker?status=${k.status}`}
              data-reveal
              className="glass glass-lift rounded-2xl p-4"
            >
              {body}
            </Link>
          ) : (
            <div key={k.label} data-reveal className="glass rounded-2xl p-4">
              {body}
            </div>
          );
        })}
      </section>

      <div className="grid gap-6 lg:grid-cols-3 [&>*]:min-w-0">
        <Card title="Campaign progress" className="lg:col-span-2">
          <div
            data-bar
            className="flex h-3 overflow-hidden rounded-full bg-white/60 ring-1 ring-inset ring-stone-900/5"
          >
            {segments.map(([st, n, cls]) =>
              n ? (
                <div
                  key={st}
                  title={`${st}: ${n}`}
                  className={cls}
                  style={{ width: `${(n / s.total) * 100}%` }}
                />
              ) : null,
            )}
          </div>
          <ul className="mt-4 grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-3">
            {segments.map(([st, n, cls]) => (
              <li
                key={st}
                className="flex items-center justify-between gap-2 text-sm"
              >
                <span className="flex items-center gap-2 text-stone-600">
                  <span className={`h-2.5 w-2.5 rounded-sm ${cls}`} />
                  {st === "NO_RESPONSE"
                    ? "No response"
                    : st.charAt(0) + st.slice(1).toLowerCase()}
                </span>
                <span className="tabular-nums font-medium text-stone-900">
                  {n}
                </span>
              </li>
            ))}
          </ul>
        </Card>

        <Card title="Budget">
          <dl className="space-y-3 text-sm">
            <div className="flex items-baseline justify-between">
              <dt className="text-stone-500">Committed</dt>
              <dd className="font-display text-2xl font-medium tabular-nums text-stone-900">
                <span data-count={budget.committed} data-format="inr">
                  {inr(budget.committed)}
                </span>
              </dd>
            </div>
            <div className="flex items-baseline justify-between">
              <dt className="text-stone-500">Confirmed deals at standard</dt>
              <dd className="tabular-nums text-stone-700">
                {inr(budget.confirmedAtStandard)}
              </dd>
            </div>
            <div className="flex items-baseline justify-between">
              <dt className="text-stone-500">Headroom kept vs. max</dt>
              <dd className="tabular-nums text-leaf-700">
                {inr(budget.savedVsMax)}
              </dd>
            </div>
            <div className="border-t border-white/70 pt-3">
              <div className="flex items-baseline justify-between text-xs text-stone-500">
                <span>Campaign ceiling</span>
                <span className="tabular-nums">{inr(budget.ceilingTotal)}</span>
              </div>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/60 ring-1 ring-inset ring-stone-900/5">
                <div
                  data-bar
                  className="h-full rounded-full bg-gradient-to-r from-leaf-400 to-leaf-600"
                  style={{
                    width: `${Math.min(100, (budget.committed / budget.ceilingTotal) * 100)}%`,
                  }}
                />
              </div>
            </div>
          </dl>
        </Card>
      </div>

      <Card
        title="Outcomes"
        action={
          <span className="text-xs text-stone-400">
            {analytics.finished
              ? `Completed in ${formatDuration(analytics.durationMs)}`
              : `Running for ${formatDuration(analytics.durationMs)}`}
          </span>
        }
      >
        <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
          {[
            [
              "Confirmation rate",
              `${analytics.confirmationRate}%`,
              `${analytics.confirmed} of ${analytics.total} invitations`,
            ],
            [
              "Average confirmed fee",
              analytics.averageConfirmedFee !== null
                ? inr(analytics.averageConfirmedFee)
                : "–",
              "per confirmed deal",
            ],
            [
              "Paid above standard",
              inr(analytics.premiumOverStandard),
              "what negotiation added",
            ],
          ].map(([label, value, sub]) => (
            <div
              key={label}
              className="rounded-xl border border-white/70 bg-white/45 px-3 py-2.5"
            >
              <dt className="text-xs text-stone-500">{label}</dt>
              <dd className="text-lg font-semibold tabular-nums text-stone-900">
                {value}
              </dd>
              <dd className="text-xs text-stone-400">{sub}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-4">
          <p className="text-xs font-medium text-stone-500">
            Why the others did not become deals
          </p>
          {analytics.unsuccessful.length === 0 ? (
            <p className="mt-1 text-sm text-stone-500">
              {analytics.resolved
                ? "Every resolved invitation became a deal."
                : "Nothing resolved yet."}
            </p>
          ) : (
            <ul className="mt-2 space-y-1.5">
              {analytics.unsuccessful.map((u) => (
                <li key={u.reason} className="flex items-center gap-3 text-sm">
                  <span className="w-64 shrink-0 truncate text-stone-700 sm:w-80">
                    {u.reason}
                  </span>
                  <span
                    data-bar
                    className="h-2 rounded-full bg-gradient-to-r from-stone-300 to-stone-400"
                    style={{
                      width: `${Math.max(6, (u.count / analytics.total) * 100)}%`,
                      maxWidth: "40%",
                    }}
                  />
                  <span className="tabular-nums text-stone-900">{u.count}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Card>

      <Card
        title="Creator outreach summary"
        action={
          report.emails.length ? (
            <span className="rounded-full bg-leaf-50 px-2 py-0.5 text-xs font-medium text-leaf-800 ring-1 ring-inset ring-leaf-200">
              {report.emails.every((e) => e.status === "SENT")
                ? "Sent"
                : "Sending"}
            </span>
          ) : (
            <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs font-medium text-stone-600 ring-1 ring-inset ring-stone-200">
              Waiting on {report.remaining.length} invitation
              {report.remaining.length === 1 ? "" : "s"}
            </span>
          )
        }
      >
        <p className="text-sm text-stone-600">
          {report.emails.length
            ? `Emailed to ${report.emails.map((e) => e.to).join(", ")} ${report.emails[0].sentAt ? relativeTime(report.emails[0].sentAt, now) : ""} with subject “${report.subject}”.`
            : `Sent automatically to ${campaign.managerEmails.join(", ")} once every invitation is resolved. Preview of the email body:`}
        </p>
        <pre className="mt-3 overflow-x-auto rounded-xl bg-white/55 p-4 font-mono text-xs leading-6 text-stone-800 ring-1 ring-white/80">
          {report.lines.map((line, i) => {
            const open = report.remaining.includes(records[i].inviteId);
            return (
              <span key={line} className={open ? "text-stone-400" : undefined}>
                {line}
                {open ? "   ← still open" : ""}
                {"\n"}
              </span>
            );
          })}
        </pre>
      </Card>

      <Card
        title="Email delivery"
        action={
          delivery.failed > 0 ? (
            <RetryEmailsButton campaignId={campaign.id} />
          ) : (
            <span className="text-xs text-leaf-700">All good</span>
          )
        }
      >
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          {[
            ["Sent", delivery.sent, "text-leaf-700"],
            ["Waiting", delivery.waiting, "text-stone-700"],
            [
              "Failed",
              delivery.failed,
              delivery.failed ? "text-rose-700" : "text-stone-700",
            ],
            ["Stopped (opt-out)", delivery.suppressed, "text-stone-700"],
          ].map(([label, n, cls]) => (
            <div
              key={label as string}
              className="rounded-lg bg-stone-50 px-3 py-2"
            >
              <dt className="text-xs text-stone-500">{label}</dt>
              <dd className={`text-lg font-semibold tabular-nums ${cls}`}>
                {n as number}
              </dd>
            </div>
          ))}
        </dl>
        {delivery.failedRows.length > 0 && (
          <ul className="mt-4 divide-y divide-white/70 text-sm">
            {delivery.failedRows.slice(0, 8).map((f) => (
              <li
                key={f.key}
                className="flex flex-col gap-0.5 py-2 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4"
              >
                <span className="text-stone-800">
                  <span className="font-mono text-xs text-stone-500">
                    {f.inviteId === "*" ? "Summary" : f.inviteId}
                  </span>{" "}
                  · {f.kind} → {f.to}
                </span>
                <span className="text-xs text-rose-700">{f.lastError}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <div className="grid gap-6 lg:grid-cols-2 [&>*]:min-w-0">
        <Card
          title="Needs attention"
          action={
            <span className="text-xs text-stone-400">
              {attention.length + inFlight.length}
            </span>
          }
        >
          {attention.length + inFlight.length === 0 ? (
            <p className="text-sm text-stone-500">Nothing waiting on you.</p>
          ) : (
            <ul className="-my-2 divide-y divide-white/70">
              {[...attention, ...inFlight].map((r) => (
                <li key={r.inviteId}>
                  <Link
                    href={`/tracker/${r.inviteId}`}
                    className="-mx-2 flex items-start justify-between gap-3 rounded-lg px-2 py-2.5 hover:bg-stone-50"
                  >
                    <span className="min-w-0">
                      <span className="block text-sm text-stone-900">
                        <span className="font-mono text-xs text-stone-500">
                          {r.inviteId}
                        </span>{" "}
                        · {r.creator.name}
                      </span>
                      <span className="block truncate text-xs text-stone-500">
                        {r.status === "ESCALATED"
                          ? `${r.escalationDecision ? "Decided" : "Awaiting your decision"} · ${r.escalationReason}`
                          : r.lastActivity}
                      </span>
                    </span>
                    <StatusBadge status={r.status} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card
          title="Recent activity"
          action={
            <Link
              href="/tracker"
              className="text-xs text-leaf-700 hover:underline"
            >
              All invitations
            </Link>
          }
        >
          {activity.length === 0 ? (
            <p className="text-sm text-stone-500">No activity yet.</p>
          ) : (
            <ol className="relative space-y-4 border-l border-stone-200 pl-4">
              {activity.map((a, i) => (
                <li key={`${a.inviteId}-${a.at}-${i}`} className="relative">
                  <span className="absolute -left-[21px] top-1.5 h-2 w-2 rounded-full bg-leaf-400 ring-4 ring-white" />
                  <Link href={`/tracker/${a.inviteId}`} className="group block">
                    <p className="text-sm text-stone-800">
                      <span className="font-medium group-hover:text-leaf-800">
                        {a.creatorName}
                      </span>
                      <span className="text-stone-400"> · </span>
                      <span className="text-stone-600">
                        {RULE_LABELS[a.rule]}
                      </span>
                    </p>
                    <p className="text-xs text-stone-500">
                      <span className="font-mono">{a.inviteId}</span> ·{" "}
                      {relativeTime(a.at, now)}
                    </p>
                  </Link>
                </li>
              ))}
            </ol>
          )}
        </Card>
      </div>
    </div>
  );
}
