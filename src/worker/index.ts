import { Hono } from "hono";
import type { AppEnv } from "./types";
import studies from "./routes/studies";

const app = new Hono<AppEnv>();

app.get("/api/health", (c) => c.json({ ok: true, service: "sound-barrier" }));

const api = new Hono<AppEnv>();
api.route("/studies", studies);
app.route("/api", api);

app.notFound((c) => c.json({ error: "not found" }, 404));

app.onError((err, c) => {
  console.error("sound-barrier error:", err);
  return c.json({ error: "internal server error" }, 500);
});

export default app;
