/**
 * Turning raw inbox messages into creator replies. Pure and deterministic.
 * A message is processed only if it clearly belongs to one open invitation AND comes from
 * that invitation's creator — everything else is skipped with a reason.
 */
import { isTerminal } from "./engine";
import { replyToken, threadRootId, tokenFromAddress } from "./mail-ids";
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
  /** Addresses the email was sent to (used to read the per-invitation reply token). */
  to?: string[];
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
  if (/^\s*(automatic reply|auto[- ]?reply|autoreply|out of (the )?office|ooo\b|away from (the )?office|on (annual )?leave|vacation reply|abwesenheit|r[ée]ponse automatique)/i.test(e.subject)) {
    return "automatic reply (out of office)";
  }
  if (/^(undeliverable|delivery status notification|mail delivery failed|returned mail)/i.test(e.subject)) return "delivery failure notice";
  return null;
}

export interface CampaignCandidates {
  campaignId: string;
  records: InvitationRecord[];
}

export type InboundMatch =
  | { action: "SKIP"; reason: string }
  | { action: "REPLY"; campaignId: string; inviteId: string; body: string; matchedBy: "reply-address" | "thread" | "subject" | "sender" }
  | { action: "REVIEW"; reason: string; body: string; suggestions: { campaignId: string; inviteId: string }[] };

const ref = (r: InvitationRecord) => ({ campaignId: r.campaignId, inviteId: r.inviteId });

/**
 * Ties a received email to exactly one invitation across ALL campaigns, or sends it for human
 * review. It never guesses. Order of evidence:
 *   1. the per-invitation reply address it was sent to   2. the email thread
 *   3. [INVITE-ID] in the subject + sender is that creator   4. sender alone, only if they have exactly one open invitation
 * A match whose sender is not the invitation's creator always goes to review.
 */
export function matchInbound(e: InboundEmail, campaigns: CampaignCandidates[], brandEmail: string, opts: { testInbox?: string } = {}): InboundMatch {
  if (sameMailbox(e.from, brandEmail)) return { action: "SKIP", reason: "sent by Glowleaf itself" };
  const automated = isAutomated(e);
  if (automated) return { action: "SKIP", reason: automated };
  const body = stripQuotedReply(e.text);
  if (!body) return { action: "SKIP", reason: "empty reply" };

  const all = campaigns.flatMap((c) => c.records);
  const fromCreator = (r: InvitationRecord) => sameMailbox(e.from, r.creator.email);
  // In test-inbox mode every email went to one tester address, so a reply from it is accepted, but only
  // on strong evidence (the invitation's own reply address or its email thread), never by guessing.
  const fromTester = Boolean(opts.testInbox) && sameMailbox(e.from, opts.testInbox!);
  const accept = (r: InvitationRecord, matchedBy: "reply-address" | "thread" | "subject" | "sender"): InboundMatch =>
    fromCreator(r) || (fromTester && (matchedBy === "reply-address" || matchedBy === "thread"))
      ? { action: "REPLY", campaignId: r.campaignId, inviteId: r.inviteId, body, matchedBy }
      : { action: "REVIEW", reason: `Sent from ${e.from}, not ${r.inviteId}'s creator address (${r.creator.email}).`, body, suggestions: [ref(r)] };

  // 1. Per-invitation reply address
  const tokens = new Set((e.to ?? []).map(tokenFromAddress).filter((t): t is string => Boolean(t)));
  if (tokens.size) {
    const hit = all.find((r) => tokens.has(replyToken(`${r.campaignId}:${r.inviteId}`)));
    if (hit) return accept(hit, "reply-address");
  }

  // 2. Email thread (In-Reply-To / References pointing at our first offer)
  const refs = new Set([e.inReplyTo ?? "", ...(e.references ?? [])].filter(Boolean));
  if (refs.size) {
    const hit = all.find((r) => refs.has(threadRootId(`${r.campaignId}:${r.inviteId}`)));
    if (hit) return accept(hit, "thread");
  }

  // 3. [INVITE-ID] in the subject
  const id = extractInviteId(e.subject);
  if (id) {
    const withId = all.filter((r) => r.inviteId === id);
    const bySender = withId.filter(fromCreator);
    if (bySender.length === 1) return accept(bySender[0], "subject");
    if (bySender.length > 1) {
      const open = bySender.filter((r) => !isTerminal(r.status));
      if (open.length === 1) return accept(open[0], "subject");
      return { action: "REVIEW", reason: `${id} exists in ${bySender.length} campaigns for this creator; cannot tell which one.`, body, suggestions: bySender.map(ref) };
    }
    if (withId.length > 0) {
      return { action: "REVIEW", reason: `Subject mentions ${id}, but ${e.from} is not that invitation's creator.`, body, suggestions: withId.map(ref) };
    }
    // The subject names an invitation that does not exist: a conflicting signal, so never fall back to guessing.
    const theirs = all.filter(fromCreator);
    return { action: "REVIEW", reason: `Subject mentions ${id}, which is not an invitation in any recent campaign.`, body, suggestions: theirs.map(ref) };
  }

  // 4. Sender alone — only when they have exactly one open invitation
  const senders = all.filter(fromCreator);
  const open = senders.filter((r) => !isTerminal(r.status));
  if (open.length === 1) return { action: "REPLY", campaignId: open[0].campaignId, inviteId: open[0].inviteId, body, matchedBy: "sender" };
  if (senders.length > 0) {
    return { action: "REVIEW", reason: `Known creator (${e.from}), but the email does not say which of their invitations it is about.`, body, suggestions: (open.length ? open : senders).map(ref) };
  }
  return { action: "REVIEW", reason: `Could not match ${e.from} to any invitation.`, body, suggestions: [] };
}
