// Record the file version at extraction time. A changed file retains its raw_files id.
export const CARD_SOURCES_SQL = `
CREATE INDEX IF NOT EXISTS idx_cards_raw_file ON knowledge_cards(raw_file_id);
CREATE TABLE knowledge_card_sources (
  card_id TEXT NOT NULL REFERENCES knowledge_cards(id) ON DELETE CASCADE,
  raw_file_id TEXT NOT NULL REFERENCES raw_files(id) ON DELETE CASCADE,
  file_hash TEXT NOT NULL,
  anchor TEXT NOT NULL,
  PRIMARY KEY (card_id, raw_file_id)
);
CREATE INDEX idx_card_sources_hash ON knowledge_card_sources(file_hash);
CREATE INDEX idx_card_sources_file ON knowledge_card_sources(raw_file_id);
INSERT INTO knowledge_card_sources
SELECT k.id, r.id, r.sha256, k.origin_anchor
FROM knowledge_cards k JOIN raw_files r ON r.id=k.raw_file_id
WHERE r.curated=1 AND r.last_parsed_at<=k.created_at AND k.status IN ('active','pending_review');
INSERT INTO schema_migrations(version,applied_at) VALUES (6, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
`
