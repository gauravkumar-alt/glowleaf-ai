/**
 * Final "Creator outreach summary" report. Pure and deterministic.
 *
 * The email body is EXACTLY one line per invitation and nothing else:
 *   INV-001 | CONFIRMED | 12000
 *   INV-002 | DECLINED | -
 * Confirmed deals show the final agreed fee as a plain integer; every other status shows "-".
 */
import { isTerminal } from "./engine";
import type { EmailMessage, InvitationRecord } from "./types";

export const SUMMARY_SUBJECT = "Creator outreach summary";

export function summaryLine(r: InvitationRecord): string {
  const fee = r.status === "CONFIRMED" && r.negotiatedFee != null ? String(Math.round(r.negotiatedFee)) : "-";
  return `${r.inviteId} | ${r.status} | ${fee}`;
}

/** Lines in the order given (the workbook's invitation order). */
export function summaryBody(records: InvitationRecord[]): string {
  return records.map(summaryLine).join("\n");
}

/** A campaign is complete when it has invitations and every one of them is in a final status. */
export function isCampaignComplete(records: InvitationRecord[]): boolean {
  return records.length > 0 && records.every((r) => isTerminal(r.status));
}

/**
 * One summary email per brand manager, listing that manager's invitations.
 * With a single manager (the normal case) this is exactly one email covering every invitation.
 */
export function buildSummaryEmails(campaignId: string, records: InvitationRecord[], brandEmail: string, now: string): EmailMessage[] {
  const byManager = new Map<string, { to: string; records: InvitationRecord[] }>();
  for (const r of records) {
    const key = r.invitation.managerEmail.trim().toLowerCase();
    if (!byManager.has(key)) byManager.set(key, { to: r.invitation.managerEmail.trim(), records: [] });
    byManager.get(key)!.records.push(r);
  }
  return [...byManager.entries()].map(([key, g], i) => ({
    id: `${campaignId}-SUMMARY-${i + 1}`,
    direction: "OUTBOUND",
    audience: "MANAGER",
    kind: "SUMMARY",
    from: brandEmail,
    to: g.to,
    subject: SUMMARY_SUBJECT,
    body: summaryBody(g.records),
    sentAt: now,
    idempotencyKey: `${campaignId}:SUMMARY:${key}`,
  }));
}
