/**
 * Reads recent messages from the Gmail inbox over IMAP (same App Password as sending).
 * Read-only: it never deletes, moves or marks messages.
 */
import { ImapFlow } from "imapflow";
import { simpleParser, type AddressObject } from "mailparser";
import type { InboundEmail } from "@/lib/domain/inbound";

export interface InboxReader {
  /** Messages received since `since`, newest last (at most `limit`). */
  fetchSince(since: Date, limit: number): Promise<InboundEmail[]>;
}

const firstAddress = (a: AddressObject | AddressObject[] | undefined) =>
  (Array.isArray(a) ? a[0] : a)?.value?.[0]?.address ?? "";

export class GmailImapInbox implements InboxReader {
  constructor(private readonly opts: { user: string; appPassword: string }) {}

  async fetchSince(since: Date, limit: number): Promise<InboundEmail[]> {
    const client = new ImapFlow({
      host: "imap.gmail.com",
      port: 993,
      secure: true,
      auth: { user: this.opts.user, pass: this.opts.appPassword },
      logger: false,
    });
    await client.connect();
    const out: InboundEmail[] = [];
    try {
      const lock = await client.getMailboxLock("INBOX", { readOnly: true });
      try {
        const found = await client.search({ since }, { uid: true });
        const uids = (Array.isArray(found) ? found : []).slice(-limit);
        if (uids.length === 0) return out;
        for await (const msg of client.fetch(uids, { source: true }, { uid: true })) {
          if (!msg.source) continue;
          const p = await simpleParser(msg.source);
          const headers: Record<string, string> = {};
          for (const [k, v] of p.headers) if (typeof v === "string") headers[k] = v;
          out.push({
            messageId: p.messageId ?? `uid-${msg.uid}`,
            from: firstAddress(p.from),
            subject: p.subject ?? "",
            text: p.text ?? "",
            date: (p.date ?? new Date()).toISOString(),
            inReplyTo: p.inReplyTo ?? null,
            references: Array.isArray(p.references) ? p.references : p.references ? [p.references] : [],
            headers,
          });
        }
      } finally {
        lock.release();
      }
    } finally {
      await client.logout().catch(() => undefined);
    }
    return out;
  }
}
