/** Pure read-model helpers for the dashboard (no UI, easy to test). */
import type { Decision, InvitationRecord, InvitationStatus, RuleId } from "./types";

export const RULE_LABELS: Record<RuleId, string> = {
  R1_INITIAL_OFFER: "Initial offer sent",
  R2_ACCEPT_CONFIRM: "Offer accepted",
  R3_ACCEPT_REQUESTED_WITHIN_MAX: "Requested fee accepted",
  R4_COUNTER_AT_MAX: "Countered at max",
  R5_GUARD_ESCALATE: "Safety guard",
  R6_DECLINE_ABOVE_MAX: "Declined above max",
  R6_DECLINE_REJECTED: "Creator declined",
  R8_ASK_CLARIFICATION: "Asked to clarify",
  R9_DECLINE_STILL_UNCLEAR: "Still unclear",
  R10_SEND_REMINDER: "Reminder sent",
  R11_MARK_NO_RESPONSE: "No response",
  R12_OPT_OUT: "Opted out",
  R13_ESCALATE: "Escalated",
  IGNORED_TERMINAL: "Ignored (final)",
  IGNORED_DUPLICATE: "Duplicate ignored",
  IGNORED_NOT_STARTED: "Ignored",
  IGNORED_ALREADY_STARTED: "Already started",
  MANAGER_DECISION_RECORDED: "Manager decision",
  IGNORED_NOT_ESCALATED: "Ignored",
};

export interface ActivityItem extends Decision {
  inviteId: string;
  creatorName: string;
  status: InvitationStatus;
}

/** Most recent meaningful decisions across all invitations, newest first. */
export function recentActivity(records: InvitationRecord[], limit = 8): ActivityItem[] {
  const items: (ActivityItem & { seq: number })[] = [];
  for (const r of records) {
    r.decisions.forEach((d, i) => {
      if (d.rule.startsWith("IGNORED")) return;
      items.push({ ...d, inviteId: r.inviteId, creatorName: r.creator.name, status: r.status, seq: i });
    });
  }
  items.sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || b.seq - a.seq || b.inviteId.localeCompare(a.inviteId));
  return items.slice(0, limit).map(({ seq: _seq, ...rest }) => {
    void _seq;
    return rest;
  });
}

export interface BudgetSummary {
  /** Sum of standard fees across all invitations. */
  standardTotal: number;
  /** Sum of approved maximums across all invitations. */
  ceilingTotal: number;
  /** Agreed fees on confirmed deals. */
  committed: number;
  /** What the confirmed deals would have cost at standard fees. */
  confirmedAtStandard: number;
  /** Headroom the agent did not use on confirmed deals (max − agreed). */
  savedVsMax: number;
}

export function budgetSummary(records: InvitationRecord[]): BudgetSummary {
  const confirmed = records.filter((r) => r.status === "CONFIRMED" && r.negotiatedFee != null);
  return {
    standardTotal: records.reduce((s, r) => s + r.creator.standardFee, 0),
    ceilingTotal: records.reduce((s, r) => s + r.creator.maxFee, 0),
    committed: confirmed.reduce((s, r) => s + (r.negotiatedFee ?? 0), 0),
    confirmedAtStandard: confirmed.reduce((s, r) => s + r.creator.standardFee, 0),
    savedVsMax: confirmed.reduce((s, r) => s + (r.creator.maxFee - (r.negotiatedFee ?? 0)), 0),
  };
}

/** Highest fee the creator ever asked for (from validated interpretations), or null. */
export function highestAsk(r: InvitationRecord): number | null {
  const asks = r.messages.map((m) => m.interpretation?.requested_fee).filter((f): f is number => typeof f === "number");
  return asks.length ? Math.max(...asks) : null;
}

export type SortKey = "inviteId" | "creator" | "campaign" | "standardFee" | "negotiatedFee" | "status" | "updatedAt";

const STATUS_ORDER: InvitationStatus[] = ["ESCALATED", "NEGOTIATING", "PENDING", "CONFIRMED", "DECLINED", "NO_RESPONSE"];

export function filterAndSort(
  records: InvitationRecord[],
  opts: { query?: string; status?: InvitationStatus | "ALL"; sort?: SortKey; dir?: "asc" | "desc" },
): InvitationRecord[] {
  const q = (opts.query ?? "").trim().toLowerCase();
  const rows = records.filter((r) => {
    if (opts.status && opts.status !== "ALL" && r.status !== opts.status) return false;
    if (!q) return true;
    return [r.inviteId, r.creator.name, r.creator.email, r.creator.niche, r.invitation.campaign].some((v) => v.toLowerCase().includes(q));
  });
  const key = opts.sort ?? "inviteId";
  const sign = opts.dir === "desc" ? -1 : 1;
  const val = (r: InvitationRecord): string | number => {
    switch (key) {
      case "creator":
        return r.creator.name.toLowerCase();
      case "campaign":
        return r.invitation.campaign.toLowerCase();
      case "standardFee":
        return r.creator.standardFee;
      case "negotiatedFee":
        return r.negotiatedFee ?? -1;
      case "status":
        return STATUS_ORDER.indexOf(r.status);
      case "updatedAt":
        return Date.parse(r.updatedAt);
      default:
        return r.inviteId;
    }
  };
  return [...rows].sort((a, b) => {
    const x = val(a);
    const y = val(b);
    const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true });
    return c * sign || a.inviteId.localeCompare(b.inviteId, undefined, { numeric: true });
  });
}

export interface DeliveryRow {
  key: string;
  inviteId: string;
  kind: string;
  to: string;
  status: "PENDING" | "SENDING" | "SENT" | "FAILED";
  failureKind?: string | null;
  lastError: string | null;
}

export interface DeliveryStats {
  sent: number;
  waiting: number;
  failed: number;
  suppressed: number;
  failedRows: DeliveryRow[];
}

/** Email delivery health for the dashboard. Emails stopped by an opt-out are counted separately. */
export function deliveryStats(rows: DeliveryRow[]): DeliveryStats {
  const isSuppressed = (r: DeliveryRow) => r.status === "FAILED" && r.failureKind === "SUPPRESSED";
  return {
    sent: rows.filter((r) => r.status === "SENT").length,
    waiting: rows.filter((r) => r.status === "PENDING" || r.status === "SENDING").length,
    failed: rows.filter((r) => r.status === "FAILED" && !isSuppressed(r)).length,
    suppressed: rows.filter(isSuppressed).length,
    failedRows: rows.filter((r) => r.status === "FAILED" && !isSuppressed(r)),
  };
}

export interface CampaignAnalytics {
  total: number;
  resolved: number;
  confirmed: number;
  /** Confirmed ÷ all invitations, 0–100. */
  confirmationRate: number;
  committed: number;
  averageConfirmedFee: number | null;
  /** Agreed fees minus the same creators' standard fees (what negotiation added). */
  premiumOverStandard: number;
  /** Approved maximums minus agreed fees on confirmed deals (budget the agent did not use). */
  keptUnderMax: number;
  /** Campaign start → last invitation resolved (or → now while running). */
  durationMs: number;
  finished: boolean;
  /** Why invitations did not become deals, most common first. */
  unsuccessful: { reason: string; count: number }[];
}

const OUTCOME_REASON: Partial<Record<RuleId, string>> = {
  R6_DECLINE_REJECTED: "Creator declined",
  R6_DECLINE_ABOVE_MAX: "Wanted more than the approved maximum",
  R9_DECLINE_STILL_UNCLEAR: "Reply stayed unclear after clarification",
  R12_OPT_OUT: "Opted out of emails",
  R11_MARK_NO_RESPONSE: "No response after reminder",
};

/** Why one finished, non-confirmed invitation ended where it did. */
export function outcomeReason(r: InvitationRecord): string | null {
  if (r.status === "CONFIRMED" || r.status === "PENDING" || r.status === "NEGOTIATING") return null;
  if (r.status === "ESCALATED") {
    const reason = (r.escalationReason ?? "").toLowerCase();
    return reason.includes("exclusivity") ? "Asked for exclusivity (escalated)" : reason.includes("usage") ? "Asked for paid-ad usage rights (escalated)" : "Escalated to manager";
  }
  for (let i = r.decisions.length - 1; i >= 0; i--) {
    const label = OUTCOME_REASON[r.decisions[i].rule];
    if (label) return label;
  }
  return r.status === "NO_RESPONSE" ? "No response after reminder" : "Declined";
}

export function campaignAnalytics(records: InvitationRecord[], campaign: { createdAt: string; completedAt: string | null }, now: string): CampaignAnalytics {
  const confirmed = records.filter((r) => r.status === "CONFIRMED" && r.negotiatedFee != null);
  const resolved = records.filter((r) => !["PENDING", "NEGOTIATING"].includes(r.status));
  const committed = confirmed.reduce((s, r) => s + (r.negotiatedFee ?? 0), 0);
  const counts = new Map<string, number>();
  for (const r of records) {
    const reason = outcomeReason(r);
    if (reason) counts.set(reason, (counts.get(reason) ?? 0) + 1);
  }
  const lastResolved = resolved.reduce((m, r) => Math.max(m, Date.parse(r.updatedAt)), Date.parse(campaign.createdAt));
  const finished = records.length > 0 && resolved.length === records.length;
  const end = finished ? Date.parse(campaign.completedAt ?? new Date(lastResolved).toISOString()) : Date.parse(now);
  return {
    total: records.length,
    resolved: resolved.length,
    confirmed: confirmed.length,
    confirmationRate: records.length ? Math.round((confirmed.length / records.length) * 100) : 0,
    committed,
    averageConfirmedFee: confirmed.length ? Math.round(committed / confirmed.length) : null,
    premiumOverStandard: confirmed.reduce((s, r) => s + ((r.negotiatedFee ?? 0) - r.creator.standardFee), 0),
    keptUnderMax: confirmed.reduce((s, r) => s + (r.creator.maxFee - (r.negotiatedFee ?? 0)), 0),
    durationMs: Math.max(0, end - Date.parse(campaign.createdAt)),
    finished,
    unsuccessful: [...counts.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason)),
  };
}

/** "3 d 4 h", "5 h 12 min", "8 min". */
export function formatDuration(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ${min % 60} min`;
  return `${Math.floor(h / 24)} d ${h % 24} h`;
}
