/** Display labels for the Email activity page and pop-up notifications (safe for client components). */
export interface EmailActivity {
  id: string;
  at: string;
  direction: "OUTBOUND" | "INBOUND";
  kind: string;
  to: string;
  toName: string;
  subject: string;
  inviteId: string;
  campaignId: string;
  campaign: string;
  status: "SENT" | "SENDING" | "FAILED" | "RECEIVED";
  failure: string | null;
  viaTestInbox: boolean;
  intent?: string | null;
}

export const KIND_LABEL: Record<string, string> = {
  INITIAL_OFFER: "Offer",
  COUNTER_AT_MAX: "Counteroffer",
  CONFIRMATION: "Confirmation",
  CLARIFICATION: "Clarification",
  REMINDER: "Reminder",
  DECLINE: "Decline",
  ESCALATION_HOLD: "Escalation hold",
  ESCALATION: "Escalation",
  SUMMARY: "Outreach summary",
  CREATOR_REPLY: "Reply",
};

export const FAILURE_LABEL: Record<string, string> = {
  SUPPRESSED: "Stopped (opted out)",
  BLOCKED: "Blocked",
  PERMANENT: "Rejected by provider",
  RETRIES_EXHAUSTED: "Failed after retries",
  ERROR: "Failed",
};

export const kindLabel = (k: string) => KIND_LABEL[k] ?? k;

/** One-line headline, e.g. "Offer sent to Pia Probe" / "Reply received from Pia Probe". */
export function headline(e: EmailActivity): string {
  if (e.direction === "INBOUND") return `Reply received from ${e.toName}`;
  if (e.status === "FAILED") return `${kindLabel(e.kind)} to ${e.toName} not sent`;
  if (e.status === "SENDING") return `Sending ${kindLabel(e.kind).toLowerCase()} to ${e.toName}`;
  return `${kindLabel(e.kind)} sent to ${e.toName}`;
}
