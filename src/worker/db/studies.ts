export interface StudyRow {
  id: string;
  user_id: string | null;
  name: string;
  prepared_by: string;
  snapshot: string;
  created_at: string;
  updated_at: string;
}

export interface StudySummary {
  id: string;
  name: string;
  preparedBy: string;
  updatedAt: string;
}

const SUMMARY_COLUMNS = "id, name, prepared_by, updated_at";

function toSummary(row: {
  id: string;
  name: string;
  prepared_by: string;
  updated_at: string;
}): StudySummary {
  return { id: row.id, name: row.name, preparedBy: row.prepared_by, updatedAt: row.updated_at };
}

export async function listStudiesForUser(db: D1Database, userId: string): Promise<StudySummary[]> {
  const { results } = await db
    .prepare(`SELECT ${SUMMARY_COLUMNS} FROM studies WHERE user_id = ? ORDER BY updated_at DESC`)
    .bind(userId)
    .all<{ id: string; name: string; prepared_by: string; updated_at: string }>();
  return results.map(toSummary);
}

export async function getStudyForUser(db: D1Database, id: string, userId: string): Promise<StudyRow | null> {
  return db
    .prepare("SELECT * FROM studies WHERE id = ? AND user_id = ?")
    .bind(id, userId)
    .first<StudyRow>();
}

export interface NewStudy {
  id: string;
  userId: string;
  name: string;
  preparedBy: string;
  snapshot: string;
  now: string;
}

export async function createStudy(db: D1Database, s: NewStudy): Promise<StudySummary> {
  await db
    .prepare(
      "INSERT INTO studies (id, user_id, name, prepared_by, snapshot, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(s.id, s.userId, s.name, s.preparedBy, s.snapshot, s.now, s.now)
    .run();
  return { id: s.id, name: s.name, preparedBy: s.preparedBy, updatedAt: s.now };
}

export interface StudyUpdate {
  id: string;
  userId: string;
  name: string;
  preparedBy: string;
  snapshot: string;
  now: string;
}

export async function updateStudyForUser(db: D1Database, s: StudyUpdate): Promise<StudySummary | null> {
  const result = await db
    .prepare(
      "UPDATE studies SET name = ?, prepared_by = ?, snapshot = ?, updated_at = ? WHERE id = ? AND user_id = ?",
    )
    .bind(s.name, s.preparedBy, s.snapshot, s.now, s.id, s.userId)
    .run();
  if (!result.meta.changes) return null;
  return { id: s.id, name: s.name, preparedBy: s.preparedBy, updatedAt: s.now };
}

export async function deleteStudyForUser(db: D1Database, id: string, userId: string): Promise<boolean> {
  const result = await db
    .prepare("DELETE FROM studies WHERE id = ? AND user_id = ?")
    .bind(id, userId)
    .run();
  return result.meta.changes > 0;
}
