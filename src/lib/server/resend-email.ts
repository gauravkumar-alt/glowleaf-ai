/**
 * Real email through Resend (resend.com): sending, reading replies, and webhook verification.
 * Server-side only. Active when SIMULATION_MODE=false and RESEND_API_KEY + EMAIL_FROM are set.
 */
import { Resend } from "resend";
import type { InboundEmail } from "@/lib/domain/inbound";
import { replyAddressFor } from "@/lib/domain/mail-ids";
import type { EmailMessage } from "@/lib/domain/types";
import { SendError, type Mailer } from "./adapters";
import { isAllowed } from "./allowlist";
import type { InboxReader } from "./inbox";

/** The slice of the Resend SDK this module uses (tests pass a fake). */
export type ResendClient = {
  emails: {
    send: Resend["emails"]["send"];
    receiving: { get: Resend["emails"]["receiving"]["get"]; list: Resend["emails"]["receiving"]["list"] };
  };
  webhooks: { verify: Resend["webhooks"]["verify"] };
};

export const makeResendClient = (apiKey: string): ResendClient => new Resend(apiKey) as unknown as ResendClient;

/** "Glowleaf <a@b.com>" → "a@b.com"; plain addresses pass through. */
export function bareAddress(value: string): string {
  const m = value.match(/<([^>]+)>/);
  return (m ? m[1] : value).trim().toLowerCase();
}

/** Temporary Resend problems are retried; anything about the email itself is not. */
export function isRetryableResendError(error: { name?: string; statusCode?: number | null } | null | undefined): boolean {
  if (!error) return true; // no response at all: network trouble
  const temporary = ["rate_limit_exceeded", "daily_quota_exceeded", "monthly_quota_exceeded", "concurrent_idempotent_requests", "application_error", "internal_server_error"];
  if (error.name && temporary.includes(error.name)) return true;
  const code = error.statusCode ?? null;
  return code === null || code === 429 || code >= 500;
}

/** First line of a redirected email: who it was really for, and that replying works. */
export const redirectNote = (intendedFor: string) =>
  `[Glowleaf test inbox] This email was addressed to ${intendedFor}. Reply normally and Glowleaf will treat your reply as theirs.\n${"-".repeat(60)}`;

export class ResendMailer implements Mailer {
  readonly mode = "live" as const;
  constructor(private readonly opts: { client: ResendClient; from: string; replyTo?: string; allowlist?: string[]; redirectTo?: string }) {}

  async send(email: EmailMessage): Promise<{ providerId: string }> {
    // Test inbox mode: deliver to EMAIL_REDIRECT_TO and say at the top who the email was for.
    // The subject is unchanged, and the stored email (dashboard, report) keeps the real recipient.
    const redirect = this.opts.redirectTo;
    const to = redirect ?? email.to;
    const redirected = Boolean(redirect) && bareAddress(email.to) !== bareAddress(redirect!);
    const text = redirected ? `${redirectNote(email.to)}\n\n${email.body}` : email.body;
    if (!isAllowed(to, this.opts.allowlist ?? [])) {
      throw new SendError(`Not sent: ${to} is not in EMAIL_ALLOWLIST.`, false, "BLOCKED");
    }
    const key = (email.idempotencyKey ?? email.id).slice(0, 256);
    const { data, error } = await this.opts.client.emails.send(
      {
        from: this.opts.from,
        to,
        subject: email.subject,
        text,
        // Creator emails get a reply address unique to their invitation; manager emails use the base address.
        ...(this.opts.replyTo ? { replyTo: email.threadId ? replyAddressFor(this.opts.replyTo, email.threadId) : this.opts.replyTo } : {}),
        headers: { "X-Glowleaf-Key": key },
      },
      // Resend refuses a repeat of the same key for 24h, so a retried send can't create a second email.
      { idempotencyKey: key },
    );
    if (error || !data) {
      throw new SendError(`Resend: ${error?.message ?? "no response"}`, isRetryableResendError(error));
    }
    return { providerId: data.id };
  }
}

type Received = NonNullable<Awaited<ReturnType<Resend["emails"]["receiving"]["get"]>>["data"]>;

export function toInboundEmail(e: Received): InboundEmail {
  const headers = Object.fromEntries(Object.entries(e.headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)]));
  const text = e.text ?? (e.html ? e.html.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ") : "");
  return {
    messageId: e.message_id || `resend-${e.id}`,
    from: bareAddress(e.from),
    subject: e.subject ?? "",
    text,
    date: e.created_at,
    inReplyTo: headers["in-reply-to"] ?? null,
    references: (headers["references"] ?? "").split(/\s+/).filter(Boolean),
    headers,
    to: [...(e.to ?? []), ...(e.received_for ?? [])].map(bareAddress),
  };
}

export class ResendInbox implements InboxReader {
  constructor(private readonly client: ResendClient) {}

  async getById(id: string): Promise<InboundEmail> {
    const { data, error } = await this.client.emails.receiving.get(id);
    if (error || !data) throw new Error(`Resend: could not read received email ${id}: ${error?.message ?? "not found"}`);
    return toInboundEmail(data);
  }

  async fetchSince(since: Date, limit: number, skip: Set<string> = new Set()): Promise<InboundEmail[]> {
    const { data, error } = await this.client.emails.receiving.list({ startDate: since.toISOString(), limit: Math.min(100, limit) });
    if (error || !data) throw new Error(`Resend: could not list received emails: ${error?.message ?? "no response"}`);
    const fresh = data.data.filter((m) => !skip.has(m.message_id)).slice(0, limit);
    const out: InboundEmail[] = [];
    for (const m of fresh.reverse()) out.push(await this.getById(m.id)); // oldest first
    return out;
  }

  /** Verifies a Resend webhook (Svix signature) and returns the event. Throws if invalid. */
  verifyWebhook(rawBody: string, h: { id: string | null; timestamp: string | null; signature: string | null }, secret: string) {
    if (!h.id || !h.timestamp || !h.signature) throw new Error("Missing webhook signature headers.");
    return this.client.webhooks.verify({
      payload: rawBody,
      headers: { id: h.id, timestamp: h.timestamp, signature: h.signature },
      webhookSecret: secret,
    });
  }
}
