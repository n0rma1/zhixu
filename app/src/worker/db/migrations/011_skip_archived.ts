import type Database from 'better-sqlite3'
import { DEFAULT_EXCLUDE_RULES } from '../../../shared/source-exclusions'

export function migrateSkipArchived(db: Database.Database) { 
  const columns = db.prepare('PRAGMA table_info(data_sources)').all() as Array<{ name: string }>
  if (!columns.some(column => column.name === 'skip_archived')) {
    db.exec('ALTER TABLE data_sources ADD COLUMN skip_archived INTEGER NOT NULL DEFAULT 1')
    db.prepare('UPDATE data_sources SET skip_archived=0 WHERE exclude_rules<>?').run(DEFAULT_EXCLUDE_RULES)
  }
  db.prepare('INSERT INTO schema_migrations(version, applied_at) VALUES (11, ?)').run(new Date().toISOString())
}