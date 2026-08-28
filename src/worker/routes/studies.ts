import { Hono } from "hono";
import type { AppEnv } from "../types";
import { requireProductAccess, requireSession } from "../middleware/session";
import { parseStudyPayload } from "./validate";
import {
  createStudy,
  deleteStudyForUser,
  getStudyForUser,
  listStudiesForUser,
  updateStudyForUser,
} from "../db/studies";

function toRouteErrorMessage(error: unknown) {
  const message = error instanceof Error ? error.message : "Unexpected error";
  const detail = error instanceof Error && error.cause instanceof Error ? error.cause.message : "";
  const combined = `${message}\n${detail}`;

  if (combined.includes("no such table") || combined.includes('from "studies"')) {
    return "The studies table is unavailable. Run `npm run db:migrate:remote` to apply migrations/0001_studies.sql to the real D1 database.";
  }

  return message;
}

const studies = new Hono<AppEnv>();
studies.use("*", requireSession, requireProductAccess("soundBarrier"));

studies.get("/", async (c) => {
  try {
    const rows = await listStudiesForUser(c.env.DB, c.var.identity.userId);
    return c.json({ studies: rows });
  } catch (error) {
    return c.json({ error: toRouteErrorMessage(error) }, 500);
  }
});

studies.post("/", async (c) => {
  const payload = await parseStudyPayload(c.req.raw);
  if ("error" in payload) return c.json({ error: payload.error }, 400);

  try {
    const now = new Date().toISOString();
    const study = await createStudy(c.env.DB, {
      id: crypto.randomUUID(),
      userId: c.var.identity.userId,
      name: payload.name,
      preparedBy: payload.preparedBy,
      snapshot: JSON.stringify(payload.snapshot),
      now,
    });
    return c.json({ study }, 201);
  } catch (error) {
    return c.json({ error: toRouteErrorMessage(error) }, 500);
  }
});

studies.get("/:id", async (c) => {
  try {
    const row = await getStudyForUser(c.env.DB, c.req.param("id"), c.var.identity.userId);
    if (!row) return c.json({ error: "Study not found" }, 404);
    return c.json({
      study: {
        id: row.id,
        name: row.name,
        preparedBy: row.prepared_by,
        snapshot: JSON.parse(row.snapshot),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      },
    });
  } catch (error) {
    return c.json({ error: toRouteErrorMessage(error) }, 500);
  }
});

studies.put("/:id", async (c) => {
  const payload = await parseStudyPayload(c.req.raw);
  if ("error" in payload) return c.json({ error: payload.error }, 400);

  try {
    const now = new Date().toISOString();
    const study = await updateStudyForUser(c.env.DB, {
      id: c.req.param("id"),
      userId: c.var.identity.userId,
      name: payload.name,
      preparedBy: payload.preparedBy,
      snapshot: JSON.stringify(payload.snapshot),
      now,
    });
    if (!study) return c.json({ error: "Study not found" }, 404);
    return c.json({ study });
  } catch (error) {
    return c.json({ error: toRouteErrorMessage(error) }, 500);
  }
});

studies.delete("/:id", async (c) => {
  try {
    const ok = await deleteStudyForUser(c.env.DB, c.req.param("id"), c.var.identity.userId);
    if (!ok) return c.json({ error: "Study not found" }, 404);
    return c.json({ ok: true });
  } catch (error) {
    return c.json({ error: toRouteErrorMessage(error) }, 500);
  }
});

export default studies;
