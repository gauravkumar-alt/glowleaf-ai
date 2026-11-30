/**
 * Adapter interfaces for the outside world, with simulation implementations.
 * Live implementations (Claude, Gmail) plug in later without touching the service or engine.
 */
import type { EmailMessage, InvitationRecord } from "@/lib/domain/types";
import { simulateInterpretation } from "@/lib/domain/sim-interpreter";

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
