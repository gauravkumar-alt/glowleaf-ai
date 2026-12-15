/**
 * Validation of the AI's structured reply interpretation.
 * The rules engine only ever sees output that passed through here, so a malformed,
 * hallucinated or low-confidence AI answer degrades safely to UNCLEAR.
 */
import { z } from "zod";
import { feeAppearsIn } from "./fees";
import { REPLY_INTENTS, type ReplyInterpretation } from "./types";

/** Below this confidence the engine treats the reply as UNCLEAR (rule 7: only clear acceptances count). */
export const MIN_CONFIDENCE = 0.7;
/** Sanity ceiling: requested fees above this are treated as not-a-fee. */
const MAX_PLAUSIBLE_FEE = 10_000_000;

export const InterpretationSchema = z.object({
  intent: z.enum(REPLY_INTENTS),
  requested_fee: z.number().finite().nullable(),
  reason: z.string().max(2000),
  confidence: z.number().min(0).max(1),
});

export interface NormalisedInterpretation extends ReplyInterpretation {
  /** Why the interpretation was changed from what the AI said, if it was. */
  adjustedBecause?: "INVALID_OUTPUT" | "LOW_CONFIDENCE";
}

export function normaliseInterpretation(raw: unknown): NormalisedInterpretation {
  const parsed = InterpretationSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      intent: "UNCLEAR",
      requested_fee: null,
      reason: "AI output did not match the required JSON schema.",
      confidence: 0,
      adjustedBecause: "INVALID_OUTPUT",
    };
  }
  const v = parsed.data;
  const fee =
    v.requested_fee !== null && v.requested_fee > 0 && v.requested_fee <= MAX_PLAUSIBLE_FEE
      ? Math.round(v.requested_fee)
      : null;

  // Opt-outs are honoured at any confidence: wrongly emailing someone who asked us to stop is worse.
  if (v.intent !== "OPT_OUT" && v.confidence < MIN_CONFIDENCE) {
    return { intent: "UNCLEAR", requested_fee: fee, reason: v.reason, confidence: v.confidence, adjustedBecause: "LOW_CONFIDENCE" };
  }
  return { intent: v.intent, requested_fee: fee, reason: v.reason, confidence: v.confidence };
}

/**
 * Grounding check for AI output: a fee the AI reports must actually appear in the creator's
 * (cleaned) reply. If it doesn't, the fee is dropped, and for fee-dependent intents the reply
 * becomes UNCLEAR, so the engine asks for clarification instead of acting on an invented number.
 * Anything that isn't a well-formed object is passed through untouched (normalise handles it).
 */
export function groundInterpretation(raw: unknown, replyText: string, currentOffer?: number): unknown {
  if (!raw || typeof raw !== "object") return raw;
  const r = raw as Record<string, unknown>;
  const fee = r.requested_fee;
  if (typeof fee !== "number" || !Number.isFinite(fee) || feeAppearsIn(replyText, fee)) return raw;
  // "Yes, count me in" accepts the fee we offered: the AI echoing that offer is not an invented number.
  if (r.intent === "ACCEPT" && currentOffer !== undefined && Math.round(fee) === currentOffer) return { ...r, requested_fee: null };
  const feeDependent = r.intent === "ACCEPT" || r.intent === "COUNTEROFFER" || r.intent === "REJECT";
  return {
    ...r,
    intent: feeDependent ? "UNCLEAR" : r.intent,
    requested_fee: null,
    reason: `[fee ${fee} not found in the reply] ${typeof r.reason === "string" ? r.reason : ""}`.trim(),
  };
}
