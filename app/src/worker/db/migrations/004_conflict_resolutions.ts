// SQLite requires rebuilding the table to extend its status CHECK constraint.
export const CONFLICT_RESOLUTIONS_SQL = `
CREATE TABLE conflict_records_v4 (
  id TEXT PRIMARY KEY,
  tier TEXT NOT NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  business_object TEXT NOT NULL,
  old_card_id TEXT NOT NULL REFERENCES knowledge_cards(id) ON DELETE CASCADE,
  new_card_id TEXT NOT NULL REFERENCES knowledge_cards(id) ON DELETE CASCADE,
  ai_advice TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN (
    'open','resolved_replace','resolved_keep_old','resolved_merge','resolved_coexist','resolved_todo'
  )) DEFAULT 'open',
  resolution_note TEXT,
  created_at TEXT NOT NULL,
  resolved_at TEXT
);
INSERT INTO conflict_records_v4
  SELECT id, tier, project_id, product_id, business_object, old_card_id, new_card_id,
         ai_advice, status, resolution_note, created_at, resolved_at FROM conflict_records;
DROP TABLE conflict_records;
ALTER TABLE conflict_records_v4 RENAME TO conflict_records;
CREATE INDEX idx_conflicts_status ON conflict_records(status, project_id);
`
