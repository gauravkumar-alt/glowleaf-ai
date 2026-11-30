import { Simulator } from "./Simulator";

export const dynamic = "force-dynamic";

export default async function SimulatorPage({ searchParams }: { searchParams: Promise<{ invite?: string }> }) {
  const { invite } = await searchParams;
  return <Simulator initialInvite={typeof invite === "string" ? invite : undefined} />;
}
