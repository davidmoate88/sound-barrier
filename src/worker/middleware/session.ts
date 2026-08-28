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

/**
 * Hono middleware factory gating a route on product entitlement. Must run
 * after `requireSession` (reads `c.var.identity`). `identity.productAccess`
 * already carries both direct per-product grants and whole-division grants
 * flattened into per-product rows by engcore-auth's `resolveSession` (see
 * that repo's src/auth/session.ts) — a division ("engineering" /
 * "health-safety") grant that covers this product shows up here the same
 * way a direct product grant does, so a single `productKey` membership
 * check covers both. Platform owners (a separate, org-independent tier)
 * always pass.
 */
export function requireProductAccess(productKey: string) {
  return async function requireProductAccessMiddleware(
    c: Context<AppEnv>,
    next: Next,
  ): Promise<Response | void> {
    const identity = c.var.identity;
    const entitled =
      identity.isPlatformOwner ||
      identity.productAccess.some((access) => access.productKey === productKey);
    if (!entitled) return c.json({ error: "forbidden" }, 403);

    await next();
  };
}
