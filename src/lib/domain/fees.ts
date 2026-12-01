/**
 * Reading rupee amounts out of a creator's reply. Pure and deterministic.
 *
 * Understands: ₹12,000 · Rs. 12k · INR 12000 · 12K · 12.5k · 1.2L · 1,20,000 · 12 thousand ·
 * 12 hazaar · twelve thousand · twenty-five k · ₹15,000 + GST · ₹15,000/-
 * Ignores: phone numbers, pincodes, dates, years, emails/URLs, follower/view counts,
 * and bare numbers with no money context.
 * With several amounts it prefers the creator's current ask over past rates ("last year I
 * charged 10k") and rejected figures ("can't do 12k"), and flags genuinely ambiguous replies.
 */

export interface FeeCandidate {
  value: number;
  index: number;
  /** Written with ₹/Rs/INR, a unit (k, lakh, thousand, hazaar) or rupee-style commas. */
  explicit: boolean;
  past: boolean;
  negated: boolean;
}

const WORD_NUM: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60,
  seventy: 70, eighty: 80, ninety: 90,
};
const UNIT = /(k\b|thousand\b|hazaa?r\b|hajaa?r\b|lakhs?\b|lacs?\b|l\b)/;
const NOISE_AFTER = /^\s*(?:\+\s*)?(followers|subscribers|subs\b|views|likes|fans|reach|impressions|people|members|audience|accounts|posts|reels|stories|videos)/i;
const MONEY_BEFORE = /(rate|fee|fees|charge|charges|budget|pay|paid|quote|cost|price|amount|rupees|offer|ask|asking|minimum|min\.?|do it for|do this for|for|at|need|want|around|about|approx|is)\s*[:\-]?\s*$/i;
const MONEY_AFTER = /^\s*(rupees|rs\b|inr\b|\/-|only\b|\+\s*gst|plus gst)/i;
const PAST = /(last (?:year|time|month|campaign|brand|collab)|previous(?:ly)?|earlier|before|used to|usually|normally|typically|in the past|\bwas\b|\bwere\b|charged|got paid|paid me|other brands? (?:pay|paid))/gi;
const CURRENT = /(\bnow\b|currently|these days|this time|instead|\bbut\b|however|can do|could do|would do|for you|for this|today|my rate is|i need|i'?d need|need at least)/gi;
const NEGATED = /(?:can'?t|cannot|won'?t|unable to|not)\s+(?:do|accept|go (?:for|with)|work (?:for|with))\s*(?:₹|rs\.?|inr)?\s*$|(?:instead of|rather than|more than|less than|than)\s*(?:₹|rs\.?|inr)?\s*$/i;

/** Blank out things that look numeric but are never fees, keeping string positions intact. */
function maskNoise(text: string): string {
  const blank = (s: string) => " ".repeat(s.length);
  return text
    .replace(/\S+@\S+\.\S+/g, blank) // emails
    .replace(/https?:\/\/\S+|www\.\S+/gi, blank) // URLs
    .replace(/\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b|\b\d{4}-\d{2}-\d{2}\b/g, blank) // dates
    .replace(/\b\d{1,2}:\d{2}\s*(?:am|pm)?\b/gi, blank) // times
    .replace(/(?:\+?\d{1,3}[\s-]?)?(?:\d[\s-]?){9,12}\d/g, (m) => (m.replace(/\D/g, "").length >= 10 ? blank(m) : m)); // phone numbers
}

function lastIndexOf(re: RegExp, s: string): number {
  let idx = -1;
  for (const m of s.matchAll(re)) idx = m.index ?? idx;
  return idx;
}

function sentenceBefore(text: string, index: number): string {
  const before = text.slice(Math.max(0, index - 60), index);
  const cut = Math.max(before.lastIndexOf("."), before.lastIndexOf("!"), before.lastIndexOf("?"), before.lastIndexOf("\n"));
  return cut >= 0 ? before.slice(cut + 1) : before;
}

export function extractFeeCandidates(raw: string): FeeCandidate[] {
  const text = maskNoise(raw);
  const out: FeeCandidate[] = [];

  const add = (value: number, index: number, end: number, explicit: boolean) => {
    if (!Number.isFinite(value) || value < 1000 || value > 10_000_000) return;
    if (NOISE_AFTER.test(text.slice(end, end + 25))) return; // "120k followers"
    const before = text.slice(Math.max(0, index - 30), index);
    if (!explicit) {
      const yearLike = value >= 1900 && value <= 2100;
      const hasContext = MONEY_BEFORE.test(before) || MONEY_AFTER.test(text.slice(end, end + 12));
      if (yearLike || !hasContext || value > 500_000) return; // pincodes, counts, random numbers
    }
    const sentence = sentenceBefore(text, index);
    const pastAt = lastIndexOf(PAST, sentence);
    const currentAt = lastIndexOf(CURRENT, sentence);
    out.push({
      value: Math.round(value),
      index,
      explicit,
      past: pastAt >= 0 && pastAt > currentAt,
      negated: NEGATED.test(before),
    });
  };

  // Digits: ₹12,000 · Rs. 12k · 12.5 K · 1.2L · 1,20,000 · 12 thousand · 12 hazaar
  const digitRe = new RegExp(String.raw`(₹|\brs\.?|\binr)?\s*(?<![\d,.])(\d{1,3}(?:,\d{2,3})+|\d+(?:\.\d+)?)(?!\d|,\d)(?:\s*${UNIT.source})?`, "gi");
  for (const m of text.matchAll(digitRe)) {
    const currency = Boolean(m[1]);
    const unit = (m[3] ?? "").toLowerCase();
    let n = Number(m[2].replace(/,/g, ""));
    if (unit === "k" || unit.startsWith("thousand") || unit.startsWith("haz") || unit.startsWith("haj")) n *= 1000;
    else if (unit.startsWith("la") || unit === "l") n *= 100000;
    add(n, m.index ?? 0, (m.index ?? 0) + m[0].length, currency || Boolean(unit) || m[2].includes(","));
  }

  // Words: "twelve thousand", "twenty-five k", "fifteen hazaar"
  const words = Object.keys(WORD_NUM).join("|");
  const wordRe = new RegExp(String.raw`\b((?:${words})(?:[\s-](?:${words}))?)\s*(thousand|hazaa?r|hajaa?r|k|lakhs?|lacs?)\b`, "gi");
  for (const m of text.matchAll(wordRe)) {
    const base = m[1].toLowerCase().split(/[\s-]/).reduce((s, w) => s + (WORD_NUM[w] ?? 0), 0);
    const unit = m[2].toLowerCase();
    add(base * (unit.startsWith("la") ? 100000 : 1000), m.index ?? 0, (m.index ?? 0) + m[0].length, true);
  }

  return out.sort((a, b) => a.index - b.index);
}

/** All plausible amounts in reading order (used by tests and for checking AI answers). */
export function extractFees(text: string): number[] {
  return extractFeeCandidates(text).map((c) => c.value);
}

/**
 * The single fee the creator is asking for now.
 * `ambiguous` = several different current amounts and no way to tell which one is meant.
 */
export function pickRequestedFee(text: string): { fee: number | null; ambiguous: boolean } {
  const cands = extractFeeCandidates(text);
  const distinct = (cs: FeeCandidate[]) => [...new Set(cs.map((c) => c.value))];
  if (distinct(cands).length === 0) return { fee: null, ambiguous: false };
  if (distinct(cands).length === 1) {
    const only = cands[0];
    return only.negated ? { fee: null, ambiguous: false } : { fee: only.value, ambiguous: false };
  }
  const live = cands.filter((c) => !c.past && !c.negated);
  const values = distinct(live);
  if (values.length === 1) return { fee: values[0], ambiguous: false };
  if (values.length === 0) return { fee: null, ambiguous: true };
  return { fee: live[live.length - 1].value, ambiguous: true };
}

/** True when `fee` (e.g. from the AI) actually appears in the creator's text (±1%). */
export function feeAppearsIn(text: string, fee: number): boolean {
  return extractFeeCandidates(text).some((c) => Math.abs(c.value - fee) <= Math.max(1, fee * 0.01));
}
