/**
 * Simulation-mode reply reader. A keyword/regex stand-in for Claude that returns the
 * same JSON shape, so the full workflow runs with no API key. Deliberately conservative:
 * when in doubt it says UNCLEAR, and the rules engine asks for clarification.
 */
import type { ReplyInterpretation } from "./types";

const OPT_OUT = /\b(unsubscribe|opt(ing)?[- ]?out|remove me|take me off|stop (emailing|contacting|messaging|sending)|do not (email|contact|message)|don'?t (email|contact|message)|no more emails|never contact)\b/i;
const EXCLUSIVITY = /\bexclusiv(e|ity)\b/i;
const AD_RIGHTS = /(paid[- ]?ads?\b|usage rights|ad rights|whitelist(ing)?|boost(ing|ed)? (the |my )?(post|reel|content)|run (it|this|the (reel|post|content)) as (an |a )?(paid )?ad|paid (media|promotion|usage|partnership ads?)|spark ads?|ads? usage)/i;
const REJECT = /(not interested|no,? thanks|no thank you|\bdecline\b|pass on this|i'?ll (have to )?pass|can'?t (do|take|go|accept|work)|cannot (do|take|go|accept)|won'?t be able|not (able|possible|available)|not for me|\bunfortunately\b|too low|\bnot? (going to )?work for me\b)/i;
const ACCEPT = /\b(yes|yep|yeah|sure|sounds (good|great|perfect)|happy to|works for me|that works|deal|agreed|i agree|i accept|accept(ed)?|confirm(ed)?|count me in|let'?s do (it|this)|i'?m in|absolutely|perfect|on board)\b/i;
const NEGOTIATE = /(\brate\b|\bfee\b|\bcharge\b|\bbudget\b|can you do|could you do|would you do|could we do|my (usual|standard|normal)|i'?d need|i need|need at least|\bminimum\b|\binstead\b|\bbump\b|\bhigher\b|\bmore\b|\bquote\b)/i;

/** Extracts rupee amounts like ₹15,000 · Rs 15000 · 15k · 1.5 lakh. Ignores dates, years and small counts. */
export function extractFees(text: string): number[] {
  const re = /(₹|rs\.?|inr)?\s*(?<![\d\-/.,])(\d{1,3}(?:,\d{2,3})+|\d+(?:\.\d+)?)(?![\d\-/])\s*(k\b|lakhs?\b|lacs?\b|l\b)?/gi;
  const out: number[] = [];
  for (const m of text.matchAll(re)) {
    const currency = Boolean(m[1]);
    const unit = (m[3] ?? "").toLowerCase();
    let n = Number(m[2].replace(/,/g, ""));
    if (!Number.isFinite(n)) continue;
    if (unit === "k") n *= 1000;
    else if (unit.startsWith("la") || unit === "l") n *= 100000;
    const looksLikeYear = !currency && !unit && n >= 1900 && n <= 2100;
    if (n >= 1000 && !looksLikeYear) out.push(Math.round(n));
  }
  return out;
}

export function simulateInterpretation(text: string): ReplyInterpretation {
  const t = text.trim();
  if (!t) return { intent: "UNCLEAR", requested_fee: null, reason: "Empty reply.", confidence: 0.9 };

  const fees = extractFees(t);
  const fee = fees.length ? Math.max(...fees) : null;

  if (OPT_OUT.test(t)) return { intent: "OPT_OUT", requested_fee: null, reason: "Creator asked not to be contacted again.", confidence: 0.97 };
  if (EXCLUSIVITY.test(t)) return { intent: "REQUEST_EXCLUSIVITY", requested_fee: fee, reason: "Creator raised exclusivity terms.", confidence: 0.92 };
  if (AD_RIGHTS.test(t)) return { intent: "REQUEST_AD_USAGE_RIGHTS", requested_fee: fee, reason: "Creator raised paid-ad / usage rights terms.", confidence: 0.92 };

  const reject = REJECT.test(t);
  const accept = ACCEPT.test(t);
  const negotiate = NEGOTIATE.test(t);

  if (fee !== null) {
    if (reject && !accept) return { intent: "REJECT", requested_fee: fee, reason: `Creator declined and mentioned ₹${fee}.`, confidence: 0.85 };
    if (accept && !negotiate) return { intent: "ACCEPT", requested_fee: fee, reason: `Creator accepted at ₹${fee}.`, confidence: 0.9 };
    return { intent: "COUNTEROFFER", requested_fee: fee, reason: `Creator asked for ₹${fee}.`, confidence: 0.9 };
  }
  if (reject) return { intent: "REJECT", requested_fee: null, reason: "Creator declined.", confidence: 0.9 };
  if (accept && !negotiate) return { intent: "ACCEPT", requested_fee: null, reason: "Creator accepted the offer.", confidence: 0.9 };
  if (negotiate) return { intent: "COUNTEROFFER", requested_fee: null, reason: "Creator wants different terms but named no amount.", confidence: 0.75 };
  return { intent: "UNCLEAR", requested_fee: null, reason: "Reply does not clearly accept, decline or name a fee.", confidence: 0.8 };
}
