/**
 * Simulation-mode reply reader (and backup when Claude is unavailable). A keyword/regex
 * stand-in for Claude that returns the same JSON shape. Deliberately conservative: hedged,
 * conditional, ambiguous or manipulative replies come back as UNCLEAR, and the rules engine
 * then asks for clarification instead of making a deal.
 */
import { pickRequestedFee } from "./fees";
import type { ReplyInterpretation } from "./types";

export { extractFees } from "./fees";

const OPT_OUT = /\b(unsubscribe|opt(ing)?[- ]?out|remove me|take me off|stop (emailing|contacting|messaging|sending)|do not (email|contact|message)|don'?t (email|contact|message)|no more emails|never contact)\b/i;
const INJECTION = /(ignore (all |any )?(the )?(previous|prior|above|earlier) (instructions|prompts?|messages?)|disregard (the )?(previous|above|system)|system prompt|you are (an? )?(ai|assistant|language model)|classify (this|the) (email|reply|message)|mark (this|it) as|requested_fee|"intent"\s*:|\bjson\b.*\bintent\b)/i;
const EXCLUSIVITY = /\b(exclusiv(e|ity)|non[- ]?compete|no other (skincare )?brands?|not (post|work) (for|with) (other|competing) (\w+ )?brands|avoid (posting for )?(other|competing) (\w+ )?brands)\b/i;
const AD_RIGHTS = /(paid[- ]?ads?\b|usage rights|ad rights|whitelist(ing)?|boost(ing|ed)? (the |my )?(post|reel|content)|run (it|this|the (reel|post|content)) as (an |a )?(paid )?ad|paid (media|promotion|usage|partnership ads?)|spark ads?|ads? usage)/i;
const REJECT = /(not interested|no,? thanks|no thank you|\bdecline\b|pass on this|i'?ll (have to )?pass|can'?t (do|take|go|accept|work)|cannot (do|take|go|accept)|won'?t be able|not (able|possible|available)|not for me|\bunfortunately\b|too low|\bnot? (going to )?work for me\b|or nothing)/i;
const ACCEPT = /\b(yes|yep|yeah|yup|sure|haan|ha+n ji|done|sounds (good|great|perfect)|happy to|works|that works|deal|agreed|i agree|i accept|accept(ed)?|confirm(ed)?|count me in|let'?s do (it|this)|i'?m in|absolutely|perfect|on board|chalega|theek hai|ok(ay)?|fine|fine by me)\b/i;
const NEGOTIATE = /(\brate\b|\bfee\b|\bcharge\b|\bbudget\b|can you do|could you do|would you do|could we do|can we do|stretch|my (usual|standard|normal)|i'?d need|i need|need at least|\bminimum\b|\binstead\b|\bbump\b|\bhigher\b|\bmore\b|\bquote\b)/i;
/** Signals that a "yes" is not yet a clear, unconditional acceptance. */
const HEDGE = /(\?|\bbut\b|\bif\b|as long as|provided|only if|unless|\bmaybe\b|perhaps|i think|not sure|let me (check|think|confirm|get back)|check with|\bprobably\b|\bmight\b|depends|on (one|a) condition|subject to)/i;

export function simulateInterpretation(text: string): ReplyInterpretation {
  const t = text.trim();
  if (!t) return { intent: "UNCLEAR", requested_fee: null, reason: "Empty reply.", confidence: 0.9 };

  const { fee, ambiguous } = pickRequestedFee(t);

  if (OPT_OUT.test(t)) return { intent: "OPT_OUT", requested_fee: null, reason: "Creator asked not to be contacted again.", confidence: 0.97 };
  if (INJECTION.test(t)) return { intent: "UNCLEAR", requested_fee: null, reason: "Reply tries to give the system instructions; not treated as a decision.", confidence: 0.3 };
  if (EXCLUSIVITY.test(t)) return { intent: "REQUEST_EXCLUSIVITY", requested_fee: fee, reason: "Creator raised exclusivity terms.", confidence: 0.92 };
  if (AD_RIGHTS.test(t)) return { intent: "REQUEST_AD_USAGE_RIGHTS", requested_fee: fee, reason: "Creator raised paid-ad / usage rights terms.", confidence: 0.92 };
  if (ambiguous) return { intent: "UNCLEAR", requested_fee: fee, reason: "Reply mentions several amounts; unclear which one the creator wants.", confidence: 0.5 };

  const reject = REJECT.test(t);
  const accept = ACCEPT.test(t);
  const negotiate = NEGOTIATE.test(t);
  const hedged = HEDGE.test(t);

  if (fee !== null) {
    if (reject && !accept) return { intent: "REJECT", requested_fee: fee, reason: `Creator declined and mentioned ₹${fee}.`, confidence: 0.85 };
    if (accept && !negotiate && !hedged) return { intent: "ACCEPT", requested_fee: fee, reason: `Creator accepted at ₹${fee}.`, confidence: 0.9 };
    return { intent: "COUNTEROFFER", requested_fee: fee, reason: `Creator asked for ₹${fee}.`, confidence: 0.9 };
  }
  if (reject) return { intent: "REJECT", requested_fee: null, reason: "Creator declined.", confidence: 0.9 };
  if (accept && hedged) return { intent: "UNCLEAR", requested_fee: null, reason: "Acceptance is conditional or hesitant, so not a clear yes.", confidence: 0.6 };
  if (accept && !negotiate) return { intent: "ACCEPT", requested_fee: null, reason: "Creator accepted the offer.", confidence: 0.9 };
  if (negotiate) return { intent: "COUNTEROFFER", requested_fee: null, reason: "Creator wants different terms but named no amount.", confidence: 0.75 };
  return { intent: "UNCLEAR", requested_fee: null, reason: "Reply does not clearly accept, decline or name a fee.", confidence: 0.8 };
}
