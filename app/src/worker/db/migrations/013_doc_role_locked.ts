import type Database from 'better-sqlite3'

// Migration 13: persist the manual doc-role decision (doc_role_locked) on raw_files
// so incremental scans and AI re-classification never override a user's demote /
// dismiss / restore choice. Default 0 keeps existing rows and tests unchanged.
export function migrateDocRoleLocked(db: Database.Database) {
  const cols = db.prepare('PRAGMA table_info(raw_files)').all() as Array<{ name: string }>
  const names = new Set(cols.map((c) => c.name))
  if (!names.has('doc_role_locked')) {
    db.exec('ALTER TABLE raw_files ADD COLUMN doc_role_locked INTEGER NOT NULL DEFAULT 0')
  }
  db.prepare('INSERT INTO schema_migrations(version, applied_at) VALUES (13, ?)').run(new Date().toISOString())
}
