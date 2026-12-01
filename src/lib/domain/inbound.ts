/**
 * Turning raw inbox messages into creator replies. Pure and deterministic.
 * A message is processed only if it clearly belongs to one open invitation AND comes from
 * that invitation's creator — everything else is skipped with a reason.
 */
import { threadRootId } from "./mail-ids";
import type { InvitationRecord } from "./types";

export interface InboundEmail {
  messageId: string;
  from: string; // bare address
  subject: string;
  text: string; // plain-text body
  date: string; // ISO
  inReplyTo?: string | null;
  references?: string[];
  headers?: Record<string, string>;
}

export type InboundDecision =
  | { action: "REPLY"; inviteId: string; body: string }
  | { action: "SKIP"; reason: string };

const norm = (s: string) => s.trim().toLowerCase();

/** "me+tag@gmail.com" and "me@gmail.com" are the same mailbox (Gmail plus-addressing). */
export function sameMailbox(a: string, b: string): boolean {
  const split = (x: string) => {
    const [local = "", domain = ""] = norm(x).split("@");
    return { local: local.split("+")[0], domain };
  };
  const x = split(a);
  const y = split(b);
  return Boolean(x.local) && x.local === y.local && x.domain === y.domain;
}

/** First [ID] in the subject, e.g. "Re: [INV-004] Glowleaf Creator Collaboration" → "INV-004". */
export function extractInviteId(subject: string): string | null {
  return subject.match(/\[([A-Za-z0-9_-]+)\]/)?.[1] ?? null;
}

/**
 * Keeps only what the creator newly wrote: drops quoted history (so old amounts in our earlier
 * emails are never read as new terms) and signatures (so phone numbers, pincodes and follower
 * counts are never read as fees). Used for every reply, whichever way it arrives.
 */
export function stripQuotedReply(text: string): string {
  const cutMarkers: { re: RegExp; allowAtStart: boolean }[] = [
    // Gmail / Apple Mail: "On Mon, 1 Dec 2026 at 10:00, X <x@y> wrote:" (may wrap onto a second line)
    { re: /^On\s[^\n]{0,200}(?:\n[^\n]{0,200})?\bwrote:\s*$/im, allowAtStart: true },
    { re: /^-{2,}\s*Original Message\s*-{2,}/im, allowAtStart: true }, // Outlook
    { re: /^From:\s.+$/im, allowAtStart: true }, // Outlook header block
    { re: /^_{5,}$/m, allowAtStart: true }, // Outlook separator
    { re: /^--\s*$/m, allowAtStart: false }, // standard signature delimiter
    { re: /^(?:sent from my|sent via|get outlook for)\b/im, allowAtStart: false }, // mobile footers
    // A sign-off on its own line starts the signature: "Regards," / "Thanks!" / "Best,"
    {
      re: /^(?:best|best regards|kind regards|warm regards|warmly|regards|cheers|thanks|thank you|thanks (?:&|and) regards|many thanks|sincerely|love|xoxo)[,.! ]*$/im,
      allowAtStart: false,
    },
  ];
  let body = text.replace(/\r\n/g, "\n");
  for (const { re, allowAtStart } of cutMarkers) {
    const m = body.match(re);
    if (m && m.index !== undefined && (m.index > 0 || allowAtStart)) body = body.slice(0, m.index);
  }
  return body
    .split("\n")
    .filter((line) => !line.trimStart().startsWith(">"))
    .join("\n")
    .trim();
}

export function isAutomated(e: InboundEmail): string | null {
  const h = Object.fromEntries(Object.entries(e.headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v).toLowerCase()]));
  if (h["auto-submitted"] && h["auto-submitted"] !== "no") return "automatic reply (Auto-Submitted)";
  if (h["x-autoreply"] || h["x-autorespond"] || h["x-auto-response-suppress"]?.includes("all")) return "automatic reply";
  if (["bulk", "junk", "auto_reply", "list"].includes(h["precedence"] ?? "")) return `automatic/bulk mail (Precedence: ${h["precedence"]})`;
  if (/^(mailer-daemon|postmaster)@/i.test(e.from)) return "delivery failure notice";
  return null;
}

/**
 * Decides what to do with one inbox message for the given campaign.
 * Matches by [INVITE-ID] in the subject, or by the email thread if the subject was edited.
 */
export function classifyInbound(e: InboundEmail, records: InvitationRecord[], brandEmail: string): InboundDecision {
  if (sameMailbox(e.from, brandEmail)) return { action: "SKIP", reason: "sent by Glowleaf itself" };
  const automated = isAutomated(e);
  if (automated) return { action: "SKIP", reason: automated };

  const byId = new Map(records.map((r) => [r.inviteId, r]));
  let record = (() => {
    const id = extractInviteId(e.subject);
    return id ? byId.get(id) : undefined;
  })();
  if (!record) {
    const refs = new Set([e.inReplyTo ?? "", ...(e.references ?? [])].filter(Boolean));
    record = records.find((r) => refs.has(threadRootId(`${r.campaignId}:${r.inviteId}`)));
  }
  if (!record) return { action: "SKIP", reason: "not about an invitation in this campaign" };

  if (!sameMailbox(e.from, record.creator.email)) {
    return { action: "SKIP", reason: `sender ${e.from} is not ${record.inviteId}'s creator` };
  }
  const body = stripQuotedReply(e.text);
  if (!body) return { action: "SKIP", reason: "empty reply" };
  return { action: "REPLY", inviteId: record.inviteId, body };
}
