import type { InvitationStatus } from "@/lib/domain/types";

const STYLES: Record<InvitationStatus, string> = {
  PENDING: "bg-stone-100 text-stone-700 ring-stone-200",
  NEGOTIATING: "bg-sky-50 text-sky-800 ring-sky-200",
  CONFIRMED: "bg-leaf-50 text-leaf-800 ring-leaf-200",
  DECLINED: "bg-rose-50 text-rose-800 ring-rose-200",
  NO_RESPONSE: "bg-stone-100 text-stone-500 ring-stone-200",
  ESCALATED: "bg-amber-50 text-amber-800 ring-amber-200",
};

const DOT: Record<InvitationStatus, string> = {
  PENDING: "bg-stone-400",
  NEGOTIATING: "bg-sky-500",
  CONFIRMED: "bg-leaf-500",
  DECLINED: "bg-rose-500",
  NO_RESPONSE: "bg-stone-300",
  ESCALATED: "bg-amber-500",
};

export const STATUS_LABEL: Record<InvitationStatus, string> = {
  PENDING: "Pending",
  NEGOTIATING: "Negotiating",
  CONFIRMED: "Confirmed",
  DECLINED: "Declined",
  NO_RESPONSE: "No response",
  ESCALATED: "Escalated",
};

export function StatusBadge({ status }: { status: InvitationStatus }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${STYLES[status]}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${DOT[status]}`} />
      {STATUS_LABEL[status]}
    </span>
  );
}
