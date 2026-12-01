import type { InboundEmail } from "@/lib/domain/inbound";

/** Source of creator replies (Resend inbound in live mode). */
export interface InboxReader {
  /**
   * Full messages received since `since` (oldest first, at most `limit`).
   * Messages whose Message-ID is in `skipMessageIds` are not fetched (already processed).
   */
  fetchSince(since: Date, limit: number, skipMessageIds?: Set<string>): Promise<InboundEmail[]>;
}
