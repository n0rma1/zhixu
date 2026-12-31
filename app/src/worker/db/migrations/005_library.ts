export const LIBRARY_SQL = `
CREATE TABLE IF NOT EXISTS knowledge_placements (
  card_id TEXT PRIMARY KEY REFERENCES knowledge_cards(id) ON DELETE CASCADE,
  detail_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS knowledge_folders (
  scope TEXT NOT NULL,
  path TEXT NOT NULL,
  PRIMARY KEY(scope, path)
);
CREATE INDEX IF NOT EXISTS idx_cards_successor ON knowledge_cards(superseded_by);
INSERT OR IGNORE INTO schema_migrations(version,applied_at) VALUES (5, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
`
