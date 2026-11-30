import { describe, expect, it } from "vitest";
import { extractFees, simulateInterpretation } from "@/lib/domain/sim-interpreter";
import { simReplyText, SIM_ACTIONS } from "@/lib/domain/sim-scenarios";
import type { Creator } from "@/lib/domain/types";

const c: Creator = { creatorId: "CR-1", name: "A", email: "a@example.com", niche: "Skincare", standardFee: 12000, maxFee: 15000 };

describe("extractFees", () => {
  it.each([
    ["₹15,000 please", [15000]],
    ["Rs. 18000", [18000]],
    ["my rate is 15k", [15000]],
    ["1.5 lakh", [150000]],
    ["INR 1,20,000", [120000]],
    ["by 2027-01-15 with 2 stories", []],
    ["deadline is 2027", []],
    ["can't do 12k, need 18k", [12000, 18000]],
  ])("%s", (text, fees) => {
    expect(extractFees(text)).toEqual(fees);
  });
});

describe("simulateInterpretation", () => {
  it.each([
    ["Yes! Sounds great, count me in.", "ACCEPT", null],
    ["Sure, happy to do it", "ACCEPT", null],
    ["Okay, ₹15,000 works for me", "ACCEPT", 15000],
    ["My usual rate is ₹14,000, could you do that?", "COUNTEROFFER", 14000],
    ["Yes, but I'd need 18k for this", "COUNTEROFFER", 18000],
    ["Could you increase the fee a bit?", "COUNTEROFFER", null],
    ["Thanks but I'm not interested", "REJECT", null],
    ["Sorry, I can't go below ₹20,000", "REJECT", 20000],
    ["Please unsubscribe me", "OPT_OUT", null],
    ["Don't email me again.", "OPT_OUT", null],
    ["I'd want this to be an exclusive partnership", "REQUEST_EXCLUSIVITY", null],
    ["Will you be running it as a paid ad? Need usage rights.", "REQUEST_AD_USAGE_RIGHTS", null],
    ["Let me think about it", "UNCLEAR", null],
    ["", "UNCLEAR", null],
  ])("%j → %s", (text, intent, fee) => {
    const r = simulateInterpretation(text);
    expect(r.intent).toBe(intent);
    expect(r.requested_fee).toBe(fee);
  });

  it("every simulator preset is read as intended", () => {
    const expected: Record<string, string> = {
      ACCEPT: "ACCEPT",
      COUNTER_WITHIN_MAX: "COUNTEROFFER",
      COUNTER_ABOVE_MAX: "COUNTEROFFER",
      ACCEPT_MAX: "ACCEPT",
      INSIST_ABOVE_MAX: "REJECT",
      REJECT: "REJECT",
      EXCLUSIVITY: "REQUEST_EXCLUSIVITY",
      AD_RIGHTS: "REQUEST_AD_USAGE_RIGHTS",
      UNCLEAR: "UNCLEAR",
      OPT_OUT: "OPT_OUT",
    };
    for (const { action } of SIM_ACTIONS) {
      if (action === "NO_REPLY") continue;
      expect(simulateInterpretation(simReplyText(action, c)).intent, action).toBe(expected[action]);
    }
    expect(simulateInterpretation(simReplyText("COUNTER_WITHIN_MAX", c)).requested_fee).toBe(13500);
    expect(simulateInterpretation(simReplyText("COUNTER_ABOVE_MAX", c)).requested_fee).toBe(18000);
  });
});
