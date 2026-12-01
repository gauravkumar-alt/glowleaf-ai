/**
 * Optional safety net while testing real email: only listed addresses/domains may receive email.
 * Entries: full addresses ("me@gmail.com", also covers me+tag@gmail.com) or domains ("@glowleaf.in").
 * Empty list = everyone allowed.
 */
import { sameMailbox } from "@/lib/domain/inbound";

export function parseAllowlist(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(/[,\s]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function isAllowed(address: string, allowlist: string[]): boolean {
  if (allowlist.length === 0) return true;
  const a = address.trim().toLowerCase();
  return allowlist.some((entry) => (entry.startsWith("@") ? a.endsWith(entry) : sameMailbox(a, entry)));
}

export class EmailBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmailBlockedError";
  }
}
