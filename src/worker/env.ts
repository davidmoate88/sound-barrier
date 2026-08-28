/**
 * Cloudflare Worker environment for the Sound Barrier product.
 *
 * `DB` (D1) is declared in wrangler.jsonc. `ENGCORE_AUTH` (a service binding
 * to the shared `engcore-auth` Worker) lands in Phase 2 alongside real
 * session resolution — see src/worker/middleware/session.ts.
 */
export interface Env {
  DB: D1Database;
}
