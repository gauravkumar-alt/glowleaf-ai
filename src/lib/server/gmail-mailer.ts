/**
 * Real email delivery through Gmail SMTP using an App Password.
 * Server-side only. Turned on only when SIMULATION_MODE=false and GMAIL_USER / GMAIL_APP_PASSWORD are set.
 */
import nodemailer, { type Transporter } from "nodemailer";
import type { EmailMessage } from "@/lib/domain/types";
import { messageIdFor, threadRootId } from "@/lib/domain/mail-ids";
import { sameMailbox } from "@/lib/domain/inbound";
import type { Mailer } from "./adapters";

export class EmailBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmailBlockedError";
  }
}

/**
 * Allowlist entries: full addresses ("me@gmail.com", which also covers me+anything@gmail.com)
 * or whole domains ("@glowleaf.in"). Empty list = everyone allowed.
 */
export function parseAllowlist(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(/[,\s]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function isAllowed(address: string, allowlist: string[]): boolean {
  if (allowlist.length === 0) return true;
  const a = address.trim().toLowerCase();
  return allowlist.some((entry) => (entry.startsWith("@") ? a.endsWith(entry) : sameMailbox(a, entry)));
}

export class GmailMailer implements Mailer {
  readonly mode = "live" as const;
  private readonly transport: Transporter;

  constructor(
    private readonly opts: { user: string; appPassword: string; fromName?: string; allowlist?: string[]; transport?: Transporter },
  ) {
    this.transport =
      opts.transport ??
      nodemailer.createTransport({
        host: "smtp.gmail.com",
        port: 465,
        secure: true,
        auth: { user: opts.user, pass: opts.appPassword },
      });
  }

  async send(email: EmailMessage): Promise<{ providerId: string }> {
    if (!isAllowed(email.to, this.opts.allowlist ?? [])) {
      throw new EmailBlockedError(`Not sent: ${email.to} is not in EMAIL_ALLOWLIST.`);
    }
    const isThreadStart = email.kind === "INITIAL_OFFER";
    const root = email.threadId ? threadRootId(email.threadId) : undefined;
    const messageId = isThreadStart && root ? root : messageIdFor(email.idempotencyKey ?? email.id);
    const info = await this.transport.sendMail({
      from: { name: this.opts.fromName ?? "Glowleaf Partnerships", address: this.opts.user },
      to: email.to,
      replyTo: this.opts.user,
      subject: email.subject,
      text: email.body,
      messageId,
      ...(root && !isThreadStart ? { inReplyTo: root, references: [root] } : {}),
      headers: { "X-Glowleaf-Key": email.idempotencyKey ?? email.id },
    });
    return { providerId: String(info.messageId ?? messageId) };
  }
}
