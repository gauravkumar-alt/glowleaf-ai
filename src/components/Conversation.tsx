import { dateTime } from "@/lib/format";
import type { InvitationRecord } from "@/lib/domain/types";

/** Email thread for one invitation: creator emails, replies (with how they were read) and manager escalations. */
export function Conversation({ record, title = "Email conversation" }: { record: InvitationRecord; title?: string }) {
  return (
    <div className="rounded-xl border border-stone-200 bg-white">
      <p className="border-b border-stone-100 px-5 py-3 text-sm font-semibold text-stone-800">
        {title} <span className="font-normal text-stone-500">({record.messages.length})</span>
      </p>
      <ol className="space-y-3 p-5">
        {record.messages.map((m) => {
          const inbound = m.direction === "INBOUND";
          const manager = m.audience === "MANAGER";
          return (
            <li key={m.id} className={`flex ${inbound ? "justify-start" : "justify-end"}`}>
              <details
                open={record.messages.length <= 4 || m === record.messages.at(-1)}
                className={`w-full max-w-[90%] rounded-xl px-4 py-3 text-sm ring-1 ${
                  manager ? "bg-amber-50 ring-amber-200" : inbound ? "bg-stone-50 ring-stone-200" : "bg-leaf-50/60 ring-leaf-200"
                }`}
              >
                <summary className="cursor-pointer list-none">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-stone-900">
                      {inbound ? record.creator.name : manager ? "Glowleaf → Brand manager" : "Glowleaf"}
                      <span className="ml-2 font-mono text-[11px] text-stone-500">{m.kind}</span>
                    </span>
                    <span className="text-[11px] text-stone-500">{dateTime(m.sentAt)}</span>
                  </div>
                  <p className="mt-0.5 text-xs text-stone-500">
                    {m.subject} · to {m.to}
                  </p>
                </summary>
                <pre className="mt-3 whitespace-pre-wrap font-sans text-sm leading-relaxed text-stone-800">{m.body}</pre>
                {m.interpretation && (
                  <p className="mt-2 text-xs text-stone-500">
                    Read as <span className="font-mono">{m.interpretation.intent}</span>
                    {m.interpretation.requested_fee ? ` · ₹${m.interpretation.requested_fee.toLocaleString("en-IN")}` : ""} · confidence{" "}
                    {m.interpretation.confidence}
                  </p>
                )}
              </details>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
