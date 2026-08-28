import type { Context, Next } from "hono";
import { resolveSessionFromRequest } from "@engcore/auth-client";
import type { AppEnv } from "../types";

/**
 * Hono middleware requiring a resolved ENGcore identity, stored in
 * `c.var.identity`. Delegates entirely to `@engcore/auth-client`'s
 * `resolveSessionFromRequest`, which reads the Auth.js session cookie off
 * the request and resolves it against engcore-auth over the `ENGCORE_AUTH`
 * service binding — this Worker never parses the cookie itself.
 */
export async function requireSession(
  c: Context<AppEnv>,
  next: Next,
): Promise<Response | void> {
  const identity = await resolveSessionFromRequest(c.req.raw, c.env);
  if (!identity) return c.json({ error: "unauthenticated" }, 401);

  c.set("identity", identity);
  await next();
}
