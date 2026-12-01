/**
 * Claude-powered reply reader.
 *
 * Claude only *describes* a creator's reply as strict JSON (intent, requested_fee, reason,
 * confidence). It never decides anything and never writes emails: the output is validated
 * (src/lib/domain/interpretation.ts) and the deterministic rules engine makes every decision.
 */
import Anthropic from "@anthropic-ai/sdk";
import type { InvitationRecord } from "@/lib/domain/types";
import type { ReplyInterpreter } from "./adapters";
import { AiReadError, buildUserMessage, INTERPRETATION_JSON_SCHEMA, SYSTEM_PROMPT } from "./reply-prompt";

// Re-exported so existing imports keep working.
export { AiReadError, buildUserMessage, INTERPRETATION_JSON_SCHEMA, SYSTEM_PROMPT };

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

/** The slice of the SDK this class uses (lets tests pass a fake client). */
export type ClaudeClient = Pick<Anthropic, "beta">;

export class ClaudeInterpreter implements ReplyInterpreter {
  readonly mode = "live" as const;
  private readonly client: ClaudeClient;

  constructor(private readonly opts: { apiKey?: string; model: string; effort: Effort; client?: ClaudeClient }) {
    this.client = opts.client ?? new Anthropic({ apiKey: opts.apiKey, maxRetries: 2, timeout: 60_000 });
  }

  async interpret(replyText: string, record: InvitationRecord): Promise<unknown> {
    let response;
    try {
      response = await this.client.beta.messages.create({
        model: this.opts.model,
        max_tokens: 4096,
        // Server-side fallback: if a safety classifier declines, the API retries on Anthropic's recommended model.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: {
          effort: this.opts.effort,
          format: { type: "json_schema", schema: INTERPRETATION_JSON_SCHEMA as unknown as Record<string, unknown> },
        },
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: buildUserMessage(replyText, record) }],
      });
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError) throw new AiReadError("Claude rejected the API key (check ANTHROPIC_API_KEY).");
      if (e instanceof Anthropic.RateLimitError) throw new AiReadError("Claude rate limit reached.");
      if (e instanceof Anthropic.APIError) throw new AiReadError(`Claude API error ${e.status ?? ""}: ${e.message}`);
      throw new AiReadError(`Could not reach Claude: ${e instanceof Error ? e.message : String(e)}`);
    }

    if (response.stop_reason === "refusal") throw new AiReadError("Claude declined to classify this reply.");
    if (response.stop_reason === "max_tokens") throw new AiReadError("Claude's answer was cut off.");

    const text = response.content
      .map((b) => (b.type === "text" ? b.text : ""))
      .join("")
      .trim();
    try {
      return JSON.parse(text);
    } catch {
      throw new AiReadError("Claude did not return valid JSON.");
    }
  }
}
