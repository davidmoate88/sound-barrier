import { Hono } from "hono";
import type { AppEnv } from "./types";
import { requireSession } from "./middleware/session";
import studies from "./routes/studies";

const app = new Hono<AppEnv>();

app.get("/api/health", (c) => c.json({ ok: true, service: "sound-barrier" }));

const api = new Hono<AppEnv>();
api.route("/studies", studies);
// GET /api/me — the caller's own resolved identity, used by the client to
// tell whether it's signed in (401 -> signed out).
api.get("/me", requireSession, (c) => c.json(c.var.identity));
app.route("/api", api);

app.notFound((c) => c.json({ error: "not found" }, 404));

app.onError((err, c) => {
  console.error("sound-barrier error:", err);
  return c.json({ error: "internal server error" }, 500);
});

export default app;
