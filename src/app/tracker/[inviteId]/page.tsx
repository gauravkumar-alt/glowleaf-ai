import { isTerminal } from "@/lib/domain/engine";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Conversation } from "@/components/Conversation";
import { EscalationDecisionForm } from "@/components/EscalationDecisionForm";
import { StatusBadge, STATUS_LABEL } from "@/components/StatusBadge";
import { highestAsk, RULE_LABELS } from "@/lib/domain/dashboard";
import type { InvitationRecord } from "@/lib/domain/types";
import { dateTime, inr, activityText } from "@/lib/format";
import { getService, isSimulation } from "@/lib/server/container";

export const dynamic = "force-dynamic";

function Panel({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="glass rounded-2xl">
      <h2 className="border-b border-white/70 px-5 py-3 text-sm font-semibold text-stone-800">
        {title}
      </h2>
      <div className="px-5 py-4">{children}</div>
    </section>
  );
}

function Row({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5 text-sm">
      <dt className="shrink-0 text-stone-500">{label}</dt>
      <dd className="min-w-0 break-words text-right text-stone-900">
        {children}
      </dd>
    </div>
  );
}

function FeeScale({ r }: { r: InvitationRecord }) {
  const ask = highestAsk(r);
  const lo = r.creator.standardFee;
  const hi = Math.max(r.creator.maxFee, ask ?? 0);
  const pos = (v: number) => (hi === lo ? 100 : ((v - lo) / (hi - lo)) * 100);
  const maxPos = pos(r.creator.maxFee);
  const marks: { v: number; label: string; cls: string }[] = [];
  if (r.negotiatedFee != null)
    marks.push({ v: r.negotiatedFee, label: "Agreed", cls: "bg-leaf-600" });
  else
    marks.push({
      v: r.currentOffer,
      label: "Current offer",
      cls: "bg-sky-500",
    });
  if (ask != null)
    marks.push({
      v: ask,
      label: ask > r.creator.maxFee ? "Asked (above max)" : "Asked",
      cls: ask > r.creator.maxFee ? "bg-rose-500" : "bg-stone-500",
    });

  return (
    <div>
      <div className="relative mt-6 h-2 rounded-full bg-rose-100">
        <div
          className="absolute inset-y-0 left-0 rounded-full bg-leaf-200"
          style={{ width: `${maxPos}%` }}
        />
        {marks.map((m) => (
          <div
            key={m.label}
            className="absolute -top-1.5 -translate-x-1/2"
            style={{ left: `${Math.min(100, Math.max(0, pos(m.v)))}%` }}
          >
            <div
              className={`h-5 w-1.5 rounded-full ring-2 ring-white ${m.cls}`}
              title={`${m.label}: ${inr(m.v)}`}
            />
          </div>
        ))}
      </div>
      <div className="relative mt-2 h-4 text-[11px] text-stone-500">
        <span className="absolute left-0">
          Standard {inr(r.creator.standardFee)}
        </span>
        {/* The max label sits under the max point, which is not the right edge when an ask went above it. */}
        <span
          className={`absolute whitespace-nowrap ${maxPos >= 99 ? "right-0" : maxPos >= 45 ? "-translate-x-full" : ""}`}
          style={maxPos >= 99 ? undefined : { left: `${maxPos}%` }}
        >
          Max {inr(r.creator.maxFee)}
        </span>
      </div>
      <ul className="mt-3 space-y-1">
        {marks.map((m) => (
          <li
            key={m.label}
            className="flex items-center justify-between text-sm"
          >
            <span className="flex items-center gap-2 text-stone-600">
              <span className={`h-2.5 w-1.5 rounded-full ${m.cls}`} />
              {m.label}
            </span>
            <span className="tabular-nums text-stone-900">{inr(m.v)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default async function InvitationPage({
  params,
  searchParams,
}: {
  params: Promise<{ inviteId: string }>;
  searchParams: Promise<{ campaign?: string }>;
}) {
  const { inviteId } = await params;
  const { campaign: campaignId } = await searchParams;
  const view = await getService().getCampaignView(typeof campaignId === "string" && campaignId ? campaignId : undefined);
  const r = view?.records.find(
    (x) => x.inviteId === decodeURIComponent(inviteId),
  );
  if (!view || !r) notFound();

  const outbox = await getService().listOutbox(view.campaign.id);
  const delivery = Object.fromEntries(
    outbox
      .filter((o) => o.inviteId === r.inviteId)
      .map((o) => [
        o.key,
        {
          status: o.status,
          failureKind: o.failureKind,
          lastError: o.lastError,
        },
      ]),
  );
  const escalationEmail = r.messages.find((m) => m.kind === "ESCALATION");
  const triggeringReply =
    r.status === "ESCALATED"
      ? r.messages.filter((m) => m.direction === "INBOUND").at(-1)
      : undefined;
  const sim = isSimulation();

  return (
    <div className="space-y-6">
      <nav className="text-sm text-stone-500">
        <Link href="/tracker" className="hover:text-leaf-700">
          Campaign tracker
        </Link>
        <span className="mx-1.5 text-stone-300">/</span>
        <span className="font-mono text-stone-700">{r.inviteId}</span>
      </nav>

      <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight text-stone-900">
              {r.creator.name}
            </h1>
            <StatusBadge status={r.status} />
          </div>
          <p className="mt-1 text-sm text-stone-500">
            <span className="font-mono">{r.inviteId}</span> ·{" "}
            {r.invitation.campaign} · {activityText(r.lastActivity)}
          </p>
        </div>
        {sim && (
          <Link
            href={`/simulator?invite=${encodeURIComponent(r.inviteId)}`}
            className="shrink-0 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900 hover:bg-amber-100"
          >
            Simulate a reply
          </Link>
        )}
      </header>

      {r.status === "ESCALATED" && (
        <section className="glass rounded-2xl !border-amber-200 !bg-amber-50/60 p-5">
          <p className="text-xs font-semibold uppercase tracking-wider text-amber-800">
            Escalated ·{" "}
            {r.escalationDecision ? "decision recorded" : "decision required"}
          </p>
          <p className="mt-2 text-sm text-amber-950">{r.escalationReason}</p>
          {triggeringReply && (
            <blockquote className="mt-3 border-l-2 border-amber-300 pl-3 text-sm italic text-stone-700">
              “{triggeringReply.body}”
            </blockquote>
          )}
          <p className="mt-3 text-sm text-stone-700">
            The agent has not agreed to or rejected these terms and will not
            email this creator again. Decide whether to accept, decline or
            modify the request, then reply to the creator directly.
          </p>
          {escalationEmail && (
            <p className="mt-2 text-xs text-stone-500">
              “{escalationEmail.subject}” sent to {escalationEmail.to} ·{" "}
              {dateTime(escalationEmail.sentAt)}
            </p>
          )}
          {r.escalationDecision && (
            <div className="mt-4 rounded-lg bg-leaf-50 px-4 py-3 text-sm text-leaf-900">
              <p className="font-medium">
                Manager decision:{" "}
                {r.escalationDecision.outcome === "APPROVED"
                  ? "approved the terms"
                  : r.escalationDecision.outcome === "REJECTED"
                    ? "rejected the terms"
                    : "other"}
                {r.escalationDecision.agreedFee !== null
                  ? ` · ${inr(r.escalationDecision.agreedFee)}`
                  : ""}
              </p>
              {r.escalationDecision.note && (
                <p className="mt-1 text-stone-700">
                  {r.escalationDecision.note}
                </p>
              )}
              <p className="mt-1 text-xs text-stone-500">
                Recorded {dateTime(r.escalationDecision.decidedAt)}
              </p>
            </div>
          )}
          <EscalationDecisionForm
            campaignId={r.campaignId}
            inviteId={r.inviteId}
            maxFee={r.creator.maxFee}
            existing={r.escalationDecision ?? null}
          />
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-6">
          <Conversation record={r} delivery={delivery} />
          <Panel title="Decision log">
            <ol className="space-y-3">
              {[...r.decisions].reverse().map((d, i) => (
                <li key={i} className="text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-[11px] text-stone-600">
                      {d.rule}
                    </span>
                    <span className="text-stone-500">
                      {RULE_LABELS[d.rule]}
                    </span>
                    <span className="ml-auto text-xs text-stone-400">
                      {dateTime(d.at)}
                    </span>
                  </div>
                  <p className="mt-1 text-stone-800">
                    {activityText(d.summary)}
                  </p>
                </li>
              ))}
            </ol>
          </Panel>
        </div>

        <aside className="space-y-6">
          <Panel title="Fee limits">
            <FeeScale r={r} />
          </Panel>

          <Panel title="Creator">
            <dl>
              <Row label="Name">{r.creator.name}</Row>
              <Row label="Creator ID">
                <span className="font-mono text-xs">{r.creator.creatorId}</span>
              </Row>
              <Row label="Email">{r.creator.email}</Row>
              <Row label="Niche">{r.creator.niche}</Row>
              {r.optedOut && (
                <Row label="Contact">Opted out, never email again</Row>
              )}
            </dl>
          </Panel>

          <Panel title="Campaign">
            <dl>
              <Row label="Campaign">{r.invitation.campaign}</Row>
              {r.invitation.product && (
                <Row label="Product">{r.invitation.product}</Row>
              )}
              <Row label="Deliverables">{r.invitation.deliverables}</Row>
              <Row label="Posting deadline">{r.invitation.postingDeadline}</Row>
              <Row label="Manager">{r.invitation.managerEmail}</Row>
            </dl>
          </Panel>

          <Panel title="Negotiation">
            <dl>
              <Row label="Initial offer">{inr(r.initialOffer)}</Row>
              <Row label="Negotiated fee">{inr(r.negotiatedFee)}</Row>
              <Row label="Emails to creator">{r.emailsSent} of 5 max</Row>
              {!isTerminal(r.status) && (
                <>
                  <Row label="Reminder">
                    {r.remindersSent ? "Used" : "Available"}
                  </Row>
                  <Row label="Clarification">
                    {r.clarificationsSent ? "Used" : "Available"}
                  </Row>
                  <Row label="Counter at max">
                    {r.counteredAtMax ? "Used" : "Available"}
                  </Row>
                </>
              )}
            </dl>
          </Panel>
          <Panel title="Status history">
            <ol className="relative space-y-3 border-l border-stone-200 pl-4">
              {r.statusHistory.map((h, i) => (
                <li key={i} className="relative text-sm">
                  <span className="absolute -left-[21px] top-1.5 h-2 w-2 rounded-full bg-leaf-400 ring-4 ring-white" />
                  <p className="text-stone-900">
                    {h.from ? `${STATUS_LABEL[h.from]} → ` : ""}
                    <span className="font-medium">{STATUS_LABEL[h.to]}</span>
                  </p>
                  <p className="text-xs text-stone-500">
                    {activityText(h.note)} · {dateTime(h.at)}
                  </p>
                </li>
              ))}
            </ol>
          </Panel>
        </aside>
      </div>
    </div>
  );
}
