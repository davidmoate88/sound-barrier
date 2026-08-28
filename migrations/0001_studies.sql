CREATE TABLE studies (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  name TEXT NOT NULL,
  prepared_by TEXT NOT NULL DEFAULT '',
  snapshot TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX studies_user_id_idx ON studies (user_id);
