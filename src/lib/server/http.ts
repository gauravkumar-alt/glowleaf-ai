import { NextResponse } from "next/server";
import { NotFoundError } from "./service";
import { ConflictError } from "./store/types";
import { isSimulation } from "./container";
import { loadConfig } from "@/lib/config";
import { checkAdmin } from "./admin";

export const json = (data: unknown, status = 200) => NextResponse.json(data, { status });
export const fail = (status: number, code: string, message: string) => json({ error: { code, message } }, status);

/** Wraps a route handler so every failure becomes a predictable JSON error instead of a crash. */
export function handle<A extends unknown[]>(fn: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (e) {
      // Compare by name, not instanceof: Next.js bundles each route separately, so the shared
      // service (cached on globalThis) may throw a different copy of the same error class.
      const name = e instanceof Error ? e.name : "";
      if (name === NotFoundError.name) return fail(404, "NOT_FOUND", (e as Error).message);
      if (name === ConflictError.name) return fail(409, "CONFLICT", "The invitation changed while processing. Please retry.");
      console.error(e);
      return fail(500, "INTERNAL_ERROR", "Something went wrong. Nothing was sent twice; it is safe to retry.");
    }
  };
}

export async function readJson(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const v = await req.json();
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function simulationOnly(): Response | null {
  return isSimulation() ? null : fail(403, "SIMULATION_ONLY", "This endpoint is only available in simulation mode.");
}

/** Returns an error response unless the request carries the admin password (only enforced with real email on). */
export function adminOnly(req: Request): Response | null {
  const res = checkAdmin(loadConfig().email.mode === "live", process.env.ADMIN_PASSWORD, req.headers.get("x-admin-password"));
  return res.ok ? null : fail(res.status, res.code, res.message);
}
