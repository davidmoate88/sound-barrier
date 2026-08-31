import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { studies } from "@/db/schema";
import { getChatGPTUser } from "@/app/chatgpt-auth";
import { parseStudyPayload } from "../validate";

function toRouteErrorMessage(error: unknown) {
  const message = error instanceof Error ? error.message : "Unexpected error";
  const detail = error instanceof Error && error.cause instanceof Error ? error.cause.message : "";
  const combined = `${message}\n${detail}`;

  if (combined.includes("no such table") || combined.includes('from "studies"')) {
    return "The studies table is unavailable. Generate the migration locally with `npm run db:generate`, then deploy so the platform can apply the generated SQL to the real D1 database.";
  }

  return message;
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getChatGPTUser();
  if (!user) return Response.json({ error: "Sign in to view your saved studies." }, { status: 401 });

  try {
    const { id } = await params;
    const db = getDb();
    const [study] = await db.select().from(studies).where(and(eq(studies.id, id), eq(studies.userId, user.userId))).limit(1);
    if (!study) return Response.json({ error: "Study not found" }, { status: 404 });

    return Response.json({ study });
  } catch (error) {
    return Response.json({ error: toRouteErrorMessage(error) }, { status: 500 });
  }
}

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getChatGPTUser();
  if (!user) return Response.json({ error: "Sign in to save studies." }, { status: 401 });

  const payload = await parseStudyPayload(request);
  if ("error" in payload) return Response.json({ error: payload.error }, { status: 400 });

  try {
    const { id } = await params;
    const db = getDb();
    const [study] = await db
      .update(studies)
      .set({ name: payload.name, preparedBy: payload.preparedBy, snapshot: payload.snapshot, updatedAt: new Date().toISOString() })
      .where(and(eq(studies.id, id), eq(studies.userId, user.userId)))
      .returning({ id: studies.id, name: studies.name, preparedBy: studies.preparedBy, updatedAt: studies.updatedAt });
    if (!study) return Response.json({ error: "Study not found" }, { status: 404 });

    return Response.json({ study });
  } catch (error) {
    return Response.json({ error: toRouteErrorMessage(error) }, { status: 500 });
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getChatGPTUser();
  if (!user) return Response.json({ error: "Sign in to manage your saved studies." }, { status: 401 });

  try {
    const { id } = await params;
    const db = getDb();
    const [study] = await db.delete(studies).where(and(eq(studies.id, id), eq(studies.userId, user.userId))).returning({ id: studies.id });
    if (!study) return Response.json({ error: "Study not found" }, { status: 404 });

    return Response.json({ ok: true });
  } catch (error) {
    return Response.json({ error: toRouteErrorMessage(error) }, { status: 500 });
  }
}
