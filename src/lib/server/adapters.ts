/**
 * Adapter interfaces for the outside world, with simulation implementations.
 * Live implementations (Claude, Resend) plug in later without touching the service or engine.
 */
import type { EmailMessage, InvitationRecord } from "@/lib/domain/types";
import { simulateInterpretation } from "@/lib/domain/sim-interpreter";

/**
 * A delivery failure. `retryable` = temporary (rate limit, provider outage) and worth trying again;
 * otherwise permanent (invalid address, rejected sender, blocked by allowlist).
 * (Checked by name/flag, not instanceof, because Next.js bundles routes separately.)
 */
export class SendError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly kind: "BLOCKED" | "PERMANENT" | "TEMPORARY" = retryable ? "TEMPORARY" : "PERMANENT",
  ) {
    super(message);
    this.name = "SendError";
  }
}

export interface Mailer {
  readonly mode: "live" | "simulation";
  /** Delivers one email. Must be safe to call again with the same idempotencyKey. */
  send(email: EmailMessage): Promise<{ providerId: string }>;
}

export interface ReplyInterpreter {
  readonly mode: "live" | "simulation";
  /** Returns RAW structured output; the rules engine validates it. */
  interpret(replyText: string, record: InvitationRecord): Promise<unknown>;
}

export class SimulatedMailer implements Mailer {
  readonly mode = "simulation" as const;
  async send(email: EmailMessage) {
    return { providerId: `sim-${email.idempotencyKey ?? email.id}` };
  }
}

export class SimulatedInterpreter implements ReplyInterpreter {
  readonly mode = "simulation" as const;
  async interpret(replyText: string) {
    return simulateInterpretation(replyText);
  }
}

/**
 * Uses the primary reader (Claude) and, if it fails or refuses, the backup (keyword reader)
 * so a reply is never lost. The fallback is marked in `reason` so it shows in the dashboard.
 */
export class FallbackInterpreter implements ReplyInterpreter {
  constructor(
    private readonly primary: ReplyInterpreter,
    private readonly backup: ReplyInterpreter,
    private readonly onFallback: (error: unknown) => void = (e) => console.warn("[glowleaf] AI reader failed, using keyword reader:", e instanceof Error ? e.message : e),
  ) {}

  get mode() {
    return this.primary.mode;
  }

  async interpret(replyText: string, record: InvitationRecord): Promise<unknown> {
    try {
      return await this.primary.interpret(replyText, record);
    } catch (e) {
      this.onFallback(e);
      const out = (await this.backup.interpret(replyText, record)) as { reason?: string };
      const why = e instanceof Error ? e.message : "AI unavailable";
      return { ...out, reason: `[keyword fallback: ${why}] ${out?.reason ?? ""}`.trim() };
    }
  }
}
