import Link from "next/link";
import type { AppConfig } from "@/lib/config";

const NAV = [
  { href: "/", label: "Overview" },
  { href: "/upload", label: "Upload campaign" },
  { href: "/tracker", label: "Campaign tracker" },
  { href: "/simulator", label: "Simulator" },
];

function LeafMark() {
  return (
    <svg viewBox="0 0 24 24" className="h-7 w-7" aria-hidden>
      <rect width="24" height="24" rx="7" className="fill-leaf-600" />
      <path
        d="M7 16.5c0-5 3.5-8.5 10-9-.3 6.3-3.8 10-9 10m0-1c1.8-2.4 4-4.2 6.5-5.5"
        fill="none"
        stroke="white"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function AppShell({ config, children }: { config: AppConfig; children: React.ReactNode }) {
  const simulated = config.email.mode === "simulation";
  return (
    <div className="min-h-screen md:flex">
      <aside className="border-b border-stone-200 bg-white md:sticky md:top-0 md:h-screen md:w-60 md:shrink-0 md:border-r md:border-b-0">
        <div className="flex items-center gap-2.5 px-5 py-4 md:py-6">
          <LeafMark />
          <div>
            <p className="text-sm font-semibold tracking-tight text-leaf-900">Glowleaf AI</p>
            <p className="text-xs text-stone-500">Creator negotiation</p>
          </div>
        </div>
        <nav className="flex gap-1 overflow-x-auto px-3 pb-3 md:flex-col md:pb-0">
          {NAV.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              className="whitespace-nowrap rounded-lg px-3 py-2 text-sm text-stone-600 hover:bg-leaf-50 hover:text-leaf-800"
            >
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="hidden px-5 pt-8 md:block">
          <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-stone-400">Integrations</p>
          <IntegrationRow label={config.ai.provider === "claude" ? "AI (Claude)" : "AI (Gemini)"} mode={config.ai.mode} />
          <IntegrationRow label="Email (Resend)" mode={config.email.mode} />
          <IntegrationRow label="Storage" mode={config.storage.mode === "supabase" ? "live" : "simulation"} liveText="Supabase" simText="Local file" />
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        {!simulated && (
          <div className="border-b border-leaf-200 bg-leaf-50 px-6 py-2 text-xs text-leaf-900">
            <span className="mr-2 rounded bg-leaf-600 px-1.5 py-0.5 font-semibold tracking-wide text-white">LIVE EMAIL</span>
            Real emails are sent via Resend from {config.email.from}. Creator replies are read{config.ai.mode === "live" ? ` by ${config.ai.provider === "claude" ? "Claude" : "Gemini"}` : ""} as they arrive.
          </div>
        )}
        {simulated && (
          <div className="border-b border-amber-200 bg-amber-50 px-6 py-2 text-xs text-amber-900">
            <span className="mr-2 rounded bg-amber-200/70 px-1.5 py-0.5 font-semibold tracking-wide">SIMULATION MODE</span>
            No real emails are sent. Play creator replies on the Simulator page
            {config.ai.mode === "live" ? ` — ${config.ai.provider === "claude" ? "Claude" : "Gemini"} reads every reply.` : "."}
          </div>
        )}
        <main className="mx-auto max-w-6xl px-4 py-8 md:px-8">{children}</main>
      </div>
    </div>
  );
}

function IntegrationRow({
  label,
  mode,
  liveText = "Live",
  simText = "Simulated",
}: {
  label: string;
  mode: "live" | "simulation";
  liveText?: string;
  simText?: string;
}) {
  const live = mode === "live";
  return (
    <div className="flex items-center justify-between py-1.5 text-xs">
      <span className="text-stone-600">{label}</span>
      <span className={`flex items-center gap-1.5 ${live ? "text-leaf-700" : "text-amber-700"}`}>
        <span className={`h-1.5 w-1.5 rounded-full ${live ? "bg-leaf-500" : "bg-amber-500"}`} />
        {live ? liveText : simText}
      </span>
    </div>
  );
}
