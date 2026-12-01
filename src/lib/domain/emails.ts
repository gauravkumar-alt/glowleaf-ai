/**
 * Email templates. Deterministic text only — the AI never writes outbound emails,
 * so it can never invent terms. Every creator email subject contains [INVITE-ID].
 */
import type { EmailMessage, InvitationRecord } from "./types";

export const SIGN_OFF = "Warm regards,\nGlowleaf Partnerships Team";

export const formatInr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

export function creatorSubject(inviteId: string, followUp: boolean) {
  return `${followUp ? "Re: " : ""}[${inviteId}] Glowleaf Creator Collaboration`;
}

export const escalationSubject = (inviteId: string) => `ESCALATION [${inviteId}]`;

const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;

function brief(r: InvitationRecord) {
  const i = r.invitation;
  return [
    `Campaign: ${i.campaign}`,
    i.product ? `Product: ${i.product}` : null,
    `Deliverables: ${i.deliverables}`,
    `Posting deadline: ${i.postingDeadline}`,
  ]
    .filter(Boolean)
    .join("\n");
}

export function initialOfferBody(r: InvitationRecord) {
  return `Hi ${firstName(r.creator.name)},

We love your ${r.creator.niche.toLowerCase()} content and would like to invite you to collaborate with Glowleaf.

${brief(r)}
Fee offered: ${formatInr(r.initialOffer)}

Could you reply to confirm whether you'd like to take this on at ${formatInr(r.initialOffer)}? If you have any questions, just reply to this email.

${SIGN_OFF}`;
}

export function counterAtMaxBody(r: InvitationRecord, requested: number, max: number) {
  return `Hi ${firstName(r.creator.name)},

Thank you for coming back to us. We aren't able to meet ${formatInr(requested)} for this campaign, but we can offer ${formatInr(max)}, which is the most we can do for these deliverables.

${brief(r)}
Revised fee: ${formatInr(max)}

Please reply to confirm if ${formatInr(max)} works for you.

${SIGN_OFF}`;
}

export function confirmationBody(r: InvitationRecord, fee: number) {
  return `Hi ${firstName(r.creator.name)},

Wonderful, we're delighted to confirm our collaboration.

${brief(r)}
Agreed fee: ${formatInr(fee)}

Our team will follow up with the product shipment and content guidelines shortly.

${SIGN_OFF}`;
}

export function clarificationBody(r: InvitationRecord) {
  return `Hi ${firstName(r.creator.name)},

Thanks for your reply. We just want to make sure we understood you correctly.

Could you let us know whether you'd like to take on this collaboration at ${formatInr(r.currentOffer)}? A simple "yes" or "no" is perfect. If you'd like a different fee, please mention the amount.

${brief(r)}

${SIGN_OFF}`;
}

export function reminderBody(r: InvitationRecord) {
  return `Hi ${firstName(r.creator.name)},

Just a gentle follow-up on our collaboration invite, in case it got buried.

${brief(r)}
Fee offered: ${formatInr(r.currentOffer)}

We'd love to hear from you. Please reply to let us know if you're interested.

${SIGN_OFF}`;
}

export function declineBody(r: InvitationRecord, kind: "ABOVE_MAX" | "REJECTED") {
  const middle =
    kind === "ABOVE_MAX"
      ? `We understand, and unfortunately we can't go above ${formatInr(r.creator.maxFee)} for this campaign, so we won't be able to proceed this time.`
      : `Thanks for letting us know. We completely understand.`;
  return `Hi ${firstName(r.creator.name)},

${middle}

We really appreciate your time and hope to work together on a future campaign.

${SIGN_OFF}`;
}

export function escalationHoldBody(r: InvitationRecord) {
  return `Hi ${firstName(r.creator.name)},

Thanks for your reply. Your request needs a quick review by our brand team, and we'll get back to you shortly.

${SIGN_OFF}`;
}

export function escalationBody(r: InvitationRecord, creatorReply: string, reason: string, appUrl?: string) {
  const history = r.messages
    .filter((m) => m.audience === "CREATOR")
    .map((m) => `--- ${m.sentAt} · ${m.direction === "INBOUND" ? "Creator" : "Glowleaf"} (${m.kind})\n${m.body}`)
    .join("\n\n");
  return `A creator request needs your decision. The agent has not agreed to or rejected it.

Creator: ${r.creator.name} (${r.creator.email})
Campaign: ${r.invitation.campaign}
Invitation ID: ${r.inviteId}
Current offer: ${formatInr(r.currentOffer)} (approved maximum ${formatInr(r.creator.maxFee)})

Reason for escalation:
${reason}

Creator's reply:
${creatorReply}

Decision required:
Decide whether to accept, decline or modify the requested terms, then reply to the creator directly. The agent will not email this creator again.${
    appUrl ? `\nReview and record your decision: ${appUrl.replace(/\/+$/, "")}/tracker/${encodeURIComponent(r.inviteId)}` : ""
  }

Conversation history:
${history || "(none)"}`;
}

export type OutboundDraft = Pick<EmailMessage, "kind" | "audience" | "to" | "subject" | "body">;
