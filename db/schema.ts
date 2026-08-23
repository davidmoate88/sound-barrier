import { sql } from "drizzle-orm";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";

export const studies = sqliteTable("studies", {
  id: text("id").primaryKey(),
  userId: text("user_id"),
  name: text("name").notNull(),
  preparedBy: text("prepared_by").notNull().default(""),
  snapshot: text("snapshot", { mode: "json" }).notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});
