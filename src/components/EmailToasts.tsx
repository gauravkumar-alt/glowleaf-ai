"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { headline, type EmailActivity } from "@/lib/email-activity";

const SHOW_MS = 9000;

/** Pop-up notifications whenever the agent sends an email or receives a reply (checks every 8 seconds). */
export function EmailToasts() {
  const [toasts, setToasts] = useState<EmailActivity[]>([]);
  const seen = useRef<Set<string> | null>(null);

  useEffect(() => {
    let stop = false;
    const check = async () => {
      try {
        const res = await fetch("/api/emails", { cache: "no-store" });
        if (!res.ok) return;
        const emails: EmailActivity[] = (await res.json()).emails;
        // Only "settled" events notify, so "Sending…" then "Sent" is one pop-up.
        const done = emails.filter((e) => e.status !== "SENDING");
        if (!seen.current) {
          seen.current = new Set(done.map((e) => e.id)); // first check: remember what already happened
          return;
        }
        const fresh = done.filter((e) => !seen.current!.has(e.id)).reverse();
        if (!fresh.length || stop) return;
        fresh.forEach((e) => seen.current!.add(e.id));
        setToasts((t) => [...t, ...fresh].slice(-4));
        for (const e of fresh) setTimeout(() => setToasts((t) => t.filter((x) => x.id !== e.id)), SHOW_MS);
      } catch {
        /* try again next time */
      }
    };
    void check();
    const t = setInterval(check, 8000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, []);

  if (!toasts.length) return null;
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-[min(92vw,380px)] flex-col gap-2" aria-live="polite">
      {toasts.map((e) => {
        const tone =
          e.direction === "INBOUND" ? "bg-sky-500" : e.status === "FAILED" ? "bg-rose-500" : "bg-leaf-500";
        return (
          <Link
            key={e.id}
            href="/emails"
            className="glass-strong pointer-events-auto flex items-start gap-3 rounded-2xl px-4 py-3 shadow-lg transition hover:-translate-y-0.5"
          >
            <span className={`mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm text-white ${tone}`} aria-hidden>
              {e.direction === "INBOUND" ? "↙" : e.status === "FAILED" ? "!" : "✓"}
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-stone-900">{headline(e)}</span>
              <span className="block truncate text-xs text-stone-600">{e.to}</span>
              <span className="block truncate text-[11px] text-stone-400">
                {e.inviteId} · {e.subject}
              </span>
            </span>
          </Link>
        );
      })}
    </div>
  );
}
