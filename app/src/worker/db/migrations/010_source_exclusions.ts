import type Database from 'better-sqlite3'
import { DEFAULT_EXCLUDE_RULES, LEGACY_EXCLUDE_RULES } from '../../../shared/source-exclusions'

export function migrateSourceExclusions(db: Database.Database) {
  // Opt in standard mounts only. An existing custom list may deliberately
  // include archived material, while new mounts may opt out at creation.
  db.exec('ALTER TABLE data_sources ADD COLUMN skip_archived INTEGER NOT NULL DEFAULT 1')
  db.prepare('UPDATE data_sources SET skip_archived=0 WHERE exclude_rules<>?').run(LEGACY_EXCLUDE_RULES)
  db.prepare('UPDATE data_sources SET exclude_rules=? WHERE exclude_rules=?')
    .run(DEFAULT_EXCLUDE_RULES, LEGACY_EXCLUDE_RULES)
  db.prepare('INSERT INTO schema_migrations(version, applied_at) VALUES (10, ?)').run(new Date().toISOString())
}
