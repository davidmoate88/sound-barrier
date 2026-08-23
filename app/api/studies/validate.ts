export type StudyPayload = { name: string; preparedBy: string; snapshot: unknown };

export async function parseStudyPayload(request: Request): Promise<StudyPayload | { error: string }> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return { error: "Request body must be valid JSON" };
  }

  if (typeof body !== "object" || body === null) return { error: "Request body must be a JSON object" };
  const payload = body as { name?: unknown; preparedBy?: unknown; snapshot?: unknown };

  if (typeof payload.name !== "string" || !payload.name.trim()) return { error: "name is required" };
  if (payload.preparedBy !== undefined && typeof payload.preparedBy !== "string") return { error: "preparedBy must be a string" };
  if (typeof payload.snapshot !== "object" || payload.snapshot === null) return { error: "snapshot is required" };

  return {
    name: payload.name.trim(),
    preparedBy: typeof payload.preparedBy === "string" ? payload.preparedBy.trim() : "",
    snapshot: payload.snapshot,
  };
}
