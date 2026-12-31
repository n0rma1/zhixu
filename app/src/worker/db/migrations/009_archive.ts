// A mixed root is a catalog, never an implicit grant to the source's legacy tier.
export const ARCHIVE_SQL = `
CREATE TABLE archive_sources (
  source_id TEXT PRIMARY KEY REFERENCES data_sources(id) ON DELETE CASCADE,
  settings TEXT NOT NULL, evidence TEXT NOT NULL DEFAULT '{}', warning TEXT, message TEXT,
  paused INTEGER NOT NULL DEFAULT 0, pending TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE archive_files (
  file_id TEXT PRIMARY KEY REFERENCES raw_files(id) ON DELETE CASCADE,
  file_hash TEXT NOT NULL, revision TEXT NOT NULL, owner TEXT, locked INTEGER NOT NULL DEFAULT 0,
  refs TEXT NOT NULL DEFAULT '[]', suggestion TEXT, external INTEGER NOT NULL DEFAULT 0,
  issue TEXT
);
CREATE INDEX idx_archive_owner ON archive_files(owner);
CREATE TABLE archive_actions (
  id TEXT PRIMARY KEY, source_id TEXT NOT NULL REFERENCES archive_sources(source_id) ON DELETE CASCADE,
  time TEXT NOT NULL, summary TEXT NOT NULL, changes TEXT NOT NULL, undone INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_archive_history ON archive_actions(source_id,time);
CREATE TABLE archive_aliases (
  alias TEXT PRIMARY KEY, target TEXT NOT NULL, source_id TEXT NOT NULL REFERENCES archive_sources(source_id) ON DELETE CASCADE
);
CREATE TABLE archive_handoffs (
  delivery_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  presales_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE
);
INSERT INTO schema_migrations(version,applied_at) VALUES (9,strftime('%Y-%m-%dT%H:%M:%fZ','now'));
`
