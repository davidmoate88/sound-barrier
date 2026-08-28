import type { Context, Next } from "hono";
import type { AppEnv } from "../types";

/**
 * Phase-1 stub: no `ENGCORE_AUTH` binding exists yet (Phase 2), so every
 * request is treated as signed out. Same response contract
 * (`{error: "unauthenticated"}`, 401) that the real middleware will use, so
 * routes and the client's error handling don't need to change when Phase 2
 * swaps this out for a real `resolveSessionFromRequest` call.
 */
export async function requireSession(
  c: Context<AppEnv>,
  _next: Next,
): Promise<Response> {
  return c.json({ error: "unauthenticated" }, 401);
}
