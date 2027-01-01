import type Database from 'better-sqlite3'

// Migration 12: persist document business-role classification on raw_files so
// AI / manual results survive re-scan fast paths. Empty doc_category keeps the
// on-the-fly rule fallback in mapCatalogedRow, so existing rows are unchanged.
export function migrateDocCategory(db: Database.Database) {
  const cols = db.prepare('PRAGMA table_info(raw_files)').all() as Array<{ name: string }>
  const names = new Set(cols.map((c) => c.name))
  if (!names.has('doc_category')) {
    db.exec("ALTER TABLE raw_files ADD COLUMN doc_category TEXT NOT NULL DEFAULT ''")
  }
  if (!names.has('doc_category_method')) {
    db.exec("ALTER TABLE raw_files ADD COLUMN doc_category_method TEXT NOT NULL DEFAULT ''")
  }
  if (!names.has('doc_category_confirmed')) {
    db.exec('ALTER TABLE raw_files ADD COLUMN doc_category_confirmed INTEGER NOT NULL DEFAULT 0')
  }
  db.prepare('INSERT INTO schema_migrations(version, applied_at) VALUES (12, ?)').run(new Date().toISOString())
}
