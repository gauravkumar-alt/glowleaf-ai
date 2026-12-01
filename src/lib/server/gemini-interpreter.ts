/**
 * Gemini-powered reply reader (Google Gen AI SDK, @google/genai).
 *
 * Gemini only *describes* a creator's reply as strict JSON (intent, requested_fee, reason,
 * confidence) using the same instructions and schema as every other reader. The output is
 * validated and fee-checked, and the deterministic rules engine makes every decision.
 */
import { ApiError, GoogleGenAI, ThinkingLevel } from "@google/genai";
import type { InvitationRecord } from "@/lib/domain/types";
import type { ReplyInterpreter } from "./adapters";
import { AiReadError, buildUserMessage, INTERPRETATION_JSON_SCHEMA, SYSTEM_PROMPT } from "./reply-prompt";

/** Stable, fast, low-cost model on the free tier (Google's recommendation for classification). */
export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

/** The slice of the SDK this class uses (tests pass a fake). */
export type GeminiClient = Pick<GoogleGenAI, "models">;

export class GeminiInterpreter implements ReplyInterpreter {
  readonly mode = "live" as const;
  private readonly client: GeminiClient;

  constructor(private readonly opts: { apiKey?: string; model?: string; minimalThinking?: boolean; client?: GeminiClient }) {
    this.client = opts.client ?? new GoogleGenAI({ apiKey: opts.apiKey });
  }

  async interpret(replyText: string, record: InvitationRecord): Promise<unknown> {
    let response;
    try {
      response = await this.client.models.generateContent({
        model: this.opts.model || DEFAULT_GEMINI_MODEL,
        contents: buildUserMessage(replyText, record),
        config: {
          systemInstruction: SYSTEM_PROMPT,
          // Strict JSON that must follow the schema (enum of the seven intents, every field required).
          responseMimeType: "application/json",
          responseJsonSchema: INTERPRETATION_JSON_SCHEMA,
          // Classification needs little reasoning: keep thinking minimal for speed and cost.
          ...(this.opts.minimalThinking === false ? {} : { thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } }),
          maxOutputTokens: 2048,
        },
      });
    } catch (e) {
      const status = e instanceof ApiError ? e.status : (e as { status?: number })?.status;
      if (status === 401 || status === 403) throw new AiReadError("Gemini rejected the API key (check GEMINI_API_KEY and that it is restricted to the Gemini API).");
      if (status === 429) throw new AiReadError("Gemini rate limit reached.");
      if (status === 402) throw new AiReadError("Gemini prepaid balance is empty.");
      if (typeof status === "number") throw new AiReadError(`Gemini API error ${status}: ${(e as Error).message}`);
      throw new AiReadError(`Could not reach Gemini: ${e instanceof Error ? e.message : String(e)}`);
    }

    if (response.promptFeedback?.blockReason) throw new AiReadError(`Gemini declined to read this reply (${response.promptFeedback.blockReason}).`);
    const finish = response.candidates?.[0]?.finishReason;
    if (finish === "MAX_TOKENS") throw new AiReadError("Gemini's answer was cut off.");
    if (finish && finish !== "STOP") throw new AiReadError(`Gemini declined to read this reply (${finish}).`);

    const text = (response.text ?? "").trim();
    if (!text) throw new AiReadError("Gemini returned an empty answer.");
    try {
      return JSON.parse(text);
    } catch {
      throw new AiReadError("Gemini did not return valid JSON.");
    }
  }
}
