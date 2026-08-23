import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { studies } from "@/db/schema";
import { getChatGPTUser } from "@/app/chatgpt-auth";
import { parseStudyPayload } from "./validate";

function toRouteErrorMessage(error: unknown) {
  const message = error instanceof Error ? error.message : "Unexpected error";
  const detail = error instanceof Error && error.cause instanceof Error ? error.cause.message : "";
  const combined = `${message}\n${detail}`;

  if (combined.includes("no such table") || combined.includes('from "studies"')) {
    return "The studies table is unavailable. Generate the migration locally with `npm run db:generate`, then deploy so the platform can apply the generated SQL to the real D1 database.";
  }

  return message;
}

export async function GET() {
  const user = await getChatGPTUser();
  if (!user) return Response.json({ error: "Sign in to view your saved studies." }, { status: 401 });

  try {
    const db = getDb();
    const rows = await db
      .select({ id: studies.id, name: studies.name, preparedBy: studies.preparedBy, updatedAt: studies.updatedAt })
      .from(studies)
      .where(eq(studies.userId, user.userId))
      .orderBy(desc(studies.updatedAt));

    return Response.json({ studies: rows });
  } catch (error) {
    return Response.json({ error: toRouteErrorMessage(error) }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const user = await getChatGPTUser();
  if (!user) return Response.json({ error: "Sign in to save studies." }, { status: 401 });

  const payload = await parseStudyPayload(request);
  if ("error" in payload) return Response.json({ error: payload.error }, { status: 400 });

  try {
    const db = getDb();
    const now = new Date().toISOString();
    const [study] = await db
      .insert(studies)
      .values({
        id: crypto.randomUUID(),
        userId: user.userId,
        name: payload.name,
        preparedBy: payload.preparedBy,
        snapshot: payload.snapshot,
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: studies.id, name: studies.name, preparedBy: studies.preparedBy, updatedAt: studies.updatedAt });

    return Response.json({ study }, { status: 201 });
  } catch (error) {
    return Response.json({ error: toRouteErrorMessage(error) }, { status: 500 });
  }
}
