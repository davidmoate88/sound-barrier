/**
 * Cloudflare Worker environment for the Sound Barrier product.
 *
 * `DB` (D1) and `ENGCORE_AUTH` (a service binding to the shared
 * `engcore-auth` Worker) are declared in wrangler.jsonc. `ENGCORE_AUTH` is
 * named to match `@engcore/auth-client`'s `AuthClientEnv` field exactly, so
 * `c.env` can be passed straight into `resolveSessionFromRequest` — see
 * src/worker/middleware/session.ts.
 */
export interface Env {
  DB: D1Database;
  ENGCORE_AUTH: Fetcher;
}
