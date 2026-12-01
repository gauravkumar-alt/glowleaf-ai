import { getInbox, getService } from "@/lib/server/container";
import { fail, handle, json } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * POST /api/webhooks/resend — Resend calls this when an email arrives at the receiving address.
 * The signature (Svix) is verified with RESEND_WEBHOOK_SECRET before anything else happens.
 * Resend retries on non-2xx; retries are harmless because each email is processed once.
 */
export const POST = handle(async (req: Request) => {
  const secret = process.env.RESEND_WEBHOOK_SECRET?.trim();
  const inbox = getInbox();
  if (!secret || !inbox) return fail(503, "WEBHOOK_NOT_CONFIGURED", "Real email or RESEND_WEBHOOK_SECRET is not configured.");

  const raw = await req.text();
  let event: { type: string; data?: { email_id?: string } };
  try {
    event = inbox.verifyWebhook(
      raw,
      { id: req.headers.get("svix-id"), timestamp: req.headers.get("svix-timestamp"), signature: req.headers.get("svix-signature") },
      secret,
    ) as typeof event;
  } catch {
    return fail(401, "INVALID_SIGNATURE", "Webhook signature could not be verified.");
  }

  if (event.type !== "email.received" || !event.data?.email_id) return json({ ignored: event.type });
  const email = await inbox.getById(event.data.email_id);
  return json(await getService().handleInboundEmail(email));
});
