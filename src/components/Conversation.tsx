import { dateTime } from "@/lib/format";
import type { InvitationRecord } from "@/lib/domain/types";

/** Email thread for one invitation: creator emails, replies (with how they were read) and manager escalations. */
export type DeliveryInfo = Record<
  string,
  { status: string; failureKind?: string | null; lastError?: string | null }
>;

const DELIVERY_LABEL: Record<string, { text: string; cls: string }> = {
  SENT: { text: "Delivered to provider", cls: "text-leaf-700" },
  PENDING: { text: "Waiting to send", cls: "text-stone-500" },
  SENDING: { text: "Sending…", cls: "text-stone-500" },
  FAILED: { text: "Not sent", cls: "text-rose-700" },
};

export function Conversation({
  record,
  title = "Email conversation",
  delivery,
}: {
  record: InvitationRecord;
  title?: string;
  delivery?: DeliveryInfo;
}) {
  return (
    <div className="glass rounded-2xl">
      <p className="border-b border-white/70 px-5 py-3 text-sm font-semibold text-stone-800">
        {title}{" "}
        <span className="font-normal text-stone-500">
          ({record.messages.length})
        </span>
      </p>
      <ol className="space-y-3 p-5">
        {record.messages.map((m) => {
          const inbound = m.direction === "INBOUND";
          const manager = m.audience === "MANAGER";
          return (
            <li
              key={m.id}
              className={`flex ${inbound ? "justify-start" : "justify-end"}`}
            >
              <details
                open={
                  record.messages.length <= 4 || m === record.messages.at(-1)
                }
                className={`w-full max-w-[90%] rounded-xl px-4 py-3 text-sm ring-1 ${
                  manager
                    ? "bg-amber-50 ring-amber-200"
                    : inbound
                      ? "bg-stone-50 ring-stone-200"
                      : "bg-leaf-50/60 ring-leaf-200"
                }`}
              >
                <summary className="cursor-pointer list-none">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-stone-900">
                      {inbound
                        ? record.creator.name
                        : manager
                          ? "Glowleaf → Brand manager"
                          : "Glowleaf"}
                    </span>
                    <span className="text-[11px] text-stone-500">
                      {dateTime(m.sentAt)}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-stone-500">
                    {m.subject} · to {m.to}
                  </p>
                </summary>
                <pre className="mt-3 whitespace-pre-wrap font-sans text-sm leading-relaxed text-stone-800">
                  {m.body}
                </pre>
                {!inbound &&
                  delivery &&
                  m.idempotencyKey &&
                  delivery[m.idempotencyKey] && (
                    <p
                      className={`mt-2 text-xs ${DELIVERY_LABEL[delivery[m.idempotencyKey].status]?.cls ?? "text-stone-500"}`}
                    >
                      {delivery[m.idempotencyKey].failureKind === "SUPPRESSED"
                        ? "Not sent: the creator opted out"
                        : (DELIVERY_LABEL[delivery[m.idempotencyKey].status]
                            ?.text ?? delivery[m.idempotencyKey].status)}
                      {delivery[m.idempotencyKey].status === "FAILED" &&
                      delivery[m.idempotencyKey].failureKind !== "SUPPRESSED" &&
                      delivery[m.idempotencyKey].lastError
                        ? ` · ${delivery[m.idempotencyKey].lastError}`
                        : ""}
                    </p>
                  )}
                {m.interpretation && (
                  <p className="mt-2 text-xs text-stone-500">
                    Read as{" "}
                    <span className="font-mono">{m.interpretation.intent}</span>
                    {m.interpretation.requested_fee
                      ? ` · ₹${m.interpretation.requested_fee.toLocaleString("en-IN")}`
                      : ""}{" "}
                    · confidence {m.interpretation.confidence}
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
