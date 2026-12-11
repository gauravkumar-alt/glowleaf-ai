import { redirect } from "next/navigation";
import { loadConfig } from "@/lib/config";
import { Simulator } from "./Simulator";

export const dynamic = "force-dynamic";

export default async function SimulatorPage({
  searchParams,
}: {
  searchParams: Promise<{ invite?: string }>;
}) {
  const { invite } = await searchParams;
  // Live email mode: there is nothing to simulate, so show the sample run instead.
  if (loadConfig().email.mode === "live") redirect("/sample");
  return (
    <Simulator
      initialInvite={typeof invite === "string" ? invite : undefined}
    />
  );
}
