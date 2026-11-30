import { getService } from "@/lib/server/container";
import { handle, json, simulationOnly } from "@/lib/server/http";

export const dynamic = "force-dynamic";

/** POST — simulation only: deletes all campaigns and simulated emails. */
export const POST = handle(async () => {
  const blocked = simulationOnly();
  if (blocked) return blocked;
  await getService().reset();
  return json({ ok: true });
});
