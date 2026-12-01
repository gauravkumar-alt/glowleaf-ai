/**
 * Password guard for actions that can send real email (start campaign, record a reply, force a
 * timeout, send the report). Only active when real email is on; simulation stays open for demos.
 * Fails closed: with real email on and no ADMIN_PASSWORD configured, those actions are refused.
 */
import { createHash, timingSafeEqual } from "node:crypto";

export type AdminCheck = { ok: true } | { ok: false; status: 401 | 503; code: string; message: string };

const digest = (s: string) => createHash("sha256").update(s).digest();

export function checkAdmin(emailLive: boolean, expected: string | undefined, provided: string | null): AdminCheck {
  if (!emailLive) return { ok: true };
  const want = expected?.trim();
  if (!want) {
    return { ok: false, status: 503, code: "ADMIN_PASSWORD_NOT_SET", message: "Real email is on, so ADMIN_PASSWORD must be set before email-sending actions are allowed." };
  }
  if (!provided || !timingSafeEqual(digest(provided.trim()), digest(want))) {
    return { ok: false, status: 401, code: "ADMIN_PASSWORD_REQUIRED", message: "Enter the admin password to perform actions that send real emails." };
  }
  return { ok: true };
}
