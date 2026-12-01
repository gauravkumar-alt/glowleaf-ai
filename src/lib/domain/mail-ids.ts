/**
 * Deterministic email Message-IDs. The same email always gets the same Message-ID, and every
 * email to one creator points back to the first offer, so Gmail shows one conversation and a
 * creator's reply can be matched to its invitation even if they edit the subject.
 */
import { createHash } from "node:crypto";

const DOMAIN = "glowleaf-ai.local";
const h = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 32);

/** Message-ID of the first email in a creator conversation (the initial offer). */
export const threadRootId = (threadId: string) => `<thread-${h(threadId)}@${DOMAIN}>`;

/** Message-ID for any other outbound email. */
export const messageIdFor = (idempotencyKey: string) => `<${h(idempotencyKey)}@${DOMAIN}>`;

/**
 * Per-invitation reply address. Creators reply to e.g. replies-3fa9c21b04de@x.resend.app, so a
 * reply can be tied to its exact invitation (and campaign) even if the subject is edited.
 */
export const replyToken = (threadId: string) => h(`reply:${threadId}`).slice(0, 12);

export function replyAddressFor(base: string, threadId: string): string {
  const at = base.lastIndexOf("@");
  if (at < 1) return base;
  return `${base.slice(0, at)}-${replyToken(threadId)}${base.slice(at)}`;
}

/** The invitation token in an address like replies-3fa9c21b04de@…, or null. */
export function tokenFromAddress(address: string): string | null {
  return address.toLowerCase().match(/-([0-9a-f]{12})@/)?.[1] ?? null;
}
