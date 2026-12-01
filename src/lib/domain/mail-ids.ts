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
