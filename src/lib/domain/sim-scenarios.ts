/** Realistic simulated creator replies, generated from each creator's own fee limits. */
import type { Creator } from "./types";

export type SimAction =
  | "ACCEPT"
  | "COUNTER_WITHIN_MAX"
  | "COUNTER_ABOVE_MAX"
  | "ACCEPT_MAX"
  | "REJECT"
  | "INSIST_ABOVE_MAX"
  | "EXCLUSIVITY"
  | "AD_RIGHTS"
  | "UNCLEAR"
  | "OPT_OUT"
  | "NO_REPLY";

export const SIM_ACTIONS: { action: SimAction; label: string; hint: string }[] = [
  { action: "ACCEPT", label: "Accept", hint: "Agrees to the current offer" },
  { action: "COUNTER_WITHIN_MAX", label: "Counter within max", hint: "Asks for a fee between standard and max" },
  { action: "COUNTER_ABOVE_MAX", label: "Ask above max", hint: "Asks for more than the approved max" },
  { action: "ACCEPT_MAX", label: "Accept max offer", hint: "Agrees to the max counteroffer" },
  { action: "INSIST_ABOVE_MAX", label: "Refuse max", hint: "Insists on a fee above max" },
  { action: "REJECT", label: "Reject", hint: "Not interested" },
  { action: "EXCLUSIVITY", label: "Ask exclusivity", hint: "Requests exclusivity terms" },
  { action: "AD_RIGHTS", label: "Ask paid-ad rights", hint: "Raises paid-ad usage rights" },
  { action: "UNCLEAR", label: "Unclear reply", hint: "Vague, no decision" },
  { action: "OPT_OUT", label: "Opt out", hint: "Asks to stop emailing" },
  { action: "NO_REPLY", label: "No reply (time passes)", hint: "Simulates the follow-up wait passing" },
];

const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const roundTo500 = (n: number) => Math.round(n / 500) * 500;

export function simReplyText(action: Exclude<SimAction, "NO_REPLY">, c: Creator): string {
  const mid = Math.max(c.standardFee + 500, roundTo500((c.standardFee + c.maxFee) / 2));
  const within = Math.min(mid, c.maxFee);
  const above = c.maxFee + 3000;
  switch (action) {
    case "ACCEPT":
      return "Hi! Yes, that sounds great — happy to do it. Count me in!";
    case "COUNTER_WITHIN_MAX":
      return `Thanks for reaching out, I love Glowleaf! My usual rate for a Reel plus stories is ${inr(within)}. Could you do that?`;
    case "COUNTER_ABOVE_MAX":
      return `Love the product! For this scope my rate would be ${inr(above)}.`;
    case "ACCEPT_MAX":
      return `Okay, ${inr(c.maxFee)} works for me. Let's do it!`;
    case "INSIST_ABOVE_MAX":
      return `Sorry, I can't go below ${inr(above)} for this.`;
    case "REJECT":
      return "Thanks for thinking of me, but I'm not interested in this one.";
    case "EXCLUSIVITY":
      return "Sounds fun! Before I commit — would you want this to be exclusive? I'd need exclusivity terms for 3 months, which affects my fee.";
    case "AD_RIGHTS":
      return "Happy to create it! If you plan to run the Reel as a paid ad, we'd need to agree usage rights for that first.";
    case "UNCLEAR":
      return "Hmm, let me think about it and see how my schedule looks.";
    case "OPT_OUT":
      return "Please remove me from your list and stop emailing me.";
  }
}

/** Scripted full-campaign demo: one story per invitation, cycling if there are more than 12. */
export const DEMO_SCRIPT: SimAction[][] = [
  ["ACCEPT"],
  ["COUNTER_WITHIN_MAX"],
  ["COUNTER_ABOVE_MAX", "ACCEPT_MAX"],
  ["COUNTER_ABOVE_MAX", "INSIST_ABOVE_MAX"],
  ["EXCLUSIVITY"],
  ["AD_RIGHTS"],
  ["UNCLEAR", "ACCEPT"],
  ["UNCLEAR", "UNCLEAR"],
  ["OPT_OUT"],
  ["NO_REPLY", "NO_REPLY"],
  ["NO_REPLY", "COUNTER_WITHIN_MAX"],
  ["REJECT"],
];
