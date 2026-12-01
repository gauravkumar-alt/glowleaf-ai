import { CheckInboxButton } from "@/components/CheckInboxButton";
import { loadConfig } from "@/lib/config";
import { Simulator } from "./Simulator";

export const dynamic = "force-dynamic";

export default async function SimulatorPage({ searchParams }: { searchParams: Promise<{ invite?: string }> }) {
  const { invite } = await searchParams;
  if (loadConfig().email.mode === "live") {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold tracking-tight text-stone-900">Simulator</h1>
        <div className="rounded-xl border border-leaf-200 bg-white p-6">
          <p className="text-sm font-medium text-leaf-900">Simulation is off: this app is sending real emails.</p>
          <p className="mt-1 text-sm text-stone-600">
            Creators reply by email. Replies are processed the moment Resend receives them (webhook), and you can also check now with the button below.
            To use the simulator again, set SIMULATION_MODE=true.
          </p>
          <div className="mt-4 flex justify-start">
            <CheckInboxButton />
          </div>
        </div>
      </div>
    );
  }
  return <Simulator initialInvite={typeof invite === "string" ? invite : undefined} />;
}
