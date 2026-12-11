import type { AppConfig } from "@/lib/config";
import { NavLinks } from "./NavLinks";
import { Ambient } from "./motion/Ambient";
import { PageReveal } from "./motion/PageReveal";

function LeafMark() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-8 w-8 drop-shadow-[0_6px_12px_rgba(33,79,55,0.35)]"
      aria-hidden
    >
      <defs>
        <linearGradient id="lm" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#4c9a6d" />
          <stop offset="1" stopColor="#1f4c35" />
        </linearGradient>
      </defs>
      <rect width="24" height="24" rx="7.5" fill="url(#lm)" />
      <rect
        x="0.5"
        y="0.5"
        width="23"
        height="11"
        rx="7"
        fill="white"
        opacity="0.16"
      />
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

export function AppShell({
  config,
  children,
}: {
  config: AppConfig;
  children: React.ReactNode;
}) {
  const simulated = config.email.mode === "simulation";
  const aiName = config.ai.provider === "claude" ? "Claude" : "Gemini";
  return (
    <div className="relative min-h-screen md:flex">
      <Ambient />
      <aside className="z-20 p-3 md:sticky md:top-0 md:h-screen md:w-64 md:shrink-0 md:p-4 md:pr-0">
        <div className="glass flex h-full flex-col rounded-3xl">
          <div className="flex items-center gap-3 px-5 py-4 md:py-6">
            <LeafMark />
            <div>
              <p className="font-display text-[17px] font-medium leading-tight tracking-tight text-leaf-900">
                Glowleaf AI
              </p>
              <p className="text-xs text-stone-500">Creator negotiation</p>
            </div>
          </div>
          <NavLinks showSimulator={simulated} />
          <div className="mt-auto hidden p-4 md:block">
            <div className="rounded-2xl border border-white/70 bg-white/35 p-3">
              <p className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-stone-400">
                Integrations
              </p>
              <IntegrationRow label={`AI (${aiName})`} mode={config.ai.mode} />
              <IntegrationRow label="Email (Resend)" mode={config.email.mode} />
              <IntegrationRow
                label="Storage"
                mode={
                  config.storage.mode === "supabase" ? "live" : "simulation"
                }
                liveText="Supabase"
                simText="Local file"
              />
            </div>
          </div>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        {simulated && (
          <div className="px-3 pt-1 md:px-8 md:pt-4">
            <div
              className={`glass-pill mx-auto flex max-w-6xl flex-wrap items-center gap-x-2 gap-y-1 rounded-full px-4 py-2 text-xs ${
                simulated ? "text-amber-900" : "text-leaf-900"
              }`}
            >
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10.5px] font-semibold tracking-wide ${
                  simulated
                    ? "bg-amber-200/80 text-amber-900"
                    : "btn-primary text-white"
                }`}
              >
                <span className="relative flex h-1.5 w-1.5">
                  <span
                    className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-70 motion-reduce:hidden ${simulated ? "bg-amber-500" : "bg-white"}`}
                  />
                  <span
                    className={`relative inline-flex h-1.5 w-1.5 rounded-full ${simulated ? "bg-amber-600" : "bg-white"}`}
                  />
                </span>
                {simulated ? "SIMULATION MODE" : "LIVE EMAIL"}
              </span>
              {simulated ? (
                <span>
                  No real emails are sent. Play creator replies on the Simulator
                  page
                  {config.ai.mode === "live"
                    ? ` — ${aiName} reads every reply.`
                    : "."}
                </span>
              ) : (
                <span>
                  {config.email.redirectTo
                    ? `Real emails are sent via Resend, redirected to a private test inbox (each names its real recipient). Replies from there are read`
                    : `Real emails are sent via Resend from ${config.email.from}. Creator replies are read`}
                  {config.ai.mode === "live" ? ` by ${aiName}` : ""} as they
                  arrive.
                </span>
              )}
            </div>
          </div>
        )}
        <main className="mx-auto max-w-6xl px-4 py-8 md:px-8">
          <PageReveal>{children}</PageReveal>
        </main>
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
      <span
        className={`flex items-center gap-1.5 font-medium ${live ? "text-leaf-700" : "text-amber-700"}`}
      >
        <span
          className={`h-1.5 w-1.5 rounded-full shadow-[0_0_8px] ${live ? "bg-leaf-500 shadow-leaf-400" : "bg-amber-500 shadow-amber-400"}`}
        />
        {live ? liveText : simText}
      </span>
    </div>
  );
}
