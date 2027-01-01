import { migrateSkipArchived } from './migrations/011_skip_archived'
import { migrateDocCategory } from './migrations/012_doc_category'
import { migrateDocRoleLocked } from './migrations/013_doc_role_locked'
import { migrateSourceExclusions } from './migrations/010_source_exclusions'
import { ARCHIVE_SQL } from './migrations/009_archive'
import { PRESENTATIONS_SQL } from './migrations/008_presentations'
import { RETIRE_CLOUD_EXAMPLE_SQL } from './migrations/007_retire_cloud_example'
import { CARD_SOURCES_SQL } from './migrations/006_card_sources'
import fs from 'fs'
import path from 'path'
import Database from 'better-sqlite3'
import { LIBRARY_SQL } from './migrations/005_library'
import { INIT_SQL } from './migrations/001_init'
import { CONFLICT_RESOLUTIONS_SQL } from './migrations/004_conflict_resolutions'

export interface ZhixuDbContext {
  db: Database.Database
  dataDir: string
  dbPath: string
  close: () => void
}

export function ensureWorkspaceDirs(dataDir: string): void {
  const subdirs = ['', 'models', 'templates', 'snapshots', 'exports', 'logs']
  for (const sub of subdirs) {
    const dir = path.join(dataDir, sub)
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true })
    }
  }
}

export function openDatabase(dataDir: string, inMemory = false): ZhixuDbContext {
  let dbPath = ':memory:'
  if (!inMemory) {
    ensureWorkspaceDirs(dataDir)
    dbPath = path.join(dataDir, 'zhixu.db')
  }

  const db = new Database(dbPath)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  db.pragma('busy_timeout = 5000')

  runMigrations(db)

  return {
    db,
    dataDir,
    dbPath,
    close: () => db.close()
  }
}

export function runMigrations(db: Database.Database): void {
  db.exec(INIT_SQL)
  const existing = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get(1) as { version: number } | undefined

  if (!existing) {
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
      1,
      new Date().toISOString()
    )
  }

  // Migration 2: File importance classification & selective curation columns on raw_files
  const cols = db.prepare('PRAGMA table_info(raw_files)').all() as Array<{ name: string }>
  const colNames = new Set(cols.map((c) => c.name))
  if (!colNames.has('doc_role')) {
    db.exec(`ALTER TABLE raw_files ADD COLUMN doc_role TEXT NOT NULL DEFAULT 'reference'`)
  }
  if (!colNames.has('importance_score')) {
    db.exec(`ALTER TABLE raw_files ADD COLUMN importance_score INTEGER NOT NULL DEFAULT 50`)
  }
  if (!colNames.has('doc_reason')) {
    db.exec(`ALTER TABLE raw_files ADD COLUMN doc_reason TEXT NOT NULL DEFAULT ''`)
  }
  if (!colNames.has('curated')) {
    db.exec(`ALTER TABLE raw_files ADD COLUMN curated INTEGER NOT NULL DEFAULT 0`)
  }
  const v2 = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get(2) as { version: number } | undefined
  if (!v2) {
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
      2,
      new Date().toISOString()
    )
  }

  // Migration 3: Multi-session assistant conversations with saved page context
  db.exec(`
    CREATE TABLE IF NOT EXISTS assistant_sessions (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'qa',
      scope TEXT NOT NULL DEFAULT 'all',
      context_page TEXT,
      context_kb_tab TEXT,
      context_project_id TEXT,
      context_deliverable_id TEXT,
      context_focus_doc_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `)
  const msgCols = db.prepare('PRAGMA table_info(assistant_messages)').all() as Array<{ name: string }>
  const msgColNames = new Set(msgCols.map((c) => c.name))
  if (!msgColNames.has('session_id')) {
    db.exec(`ALTER TABLE assistant_messages ADD COLUMN session_id TEXT NOT NULL DEFAULT 'sess_default'`)
  }
  const v3 = db
    .prepare('SELECT version FROM schema_migrations WHERE version = ?')
    .get(3) as { version: number } | undefined
  if (!v3) {
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
      3,
      new Date().toISOString()
    )
  }

  db.transaction(() => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version = 4').get()) return
    db.exec(CONFLICT_RESOLUTIONS_SQL)
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (4, ?)').run(new Date().toISOString())
  })()
  db.transaction(() => db.exec(LIBRARY_SQL))()
  db.transaction(() => {
    if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 6').get()) db.exec(CARD_SOURCES_SQL)
  })()
  db.transaction(() => {
    if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 7').get()) db.exec(RETIRE_CLOUD_EXAMPLE_SQL)
  })()
  db.transaction(() => {
    if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 8').get()) db.exec(PRESENTATIONS_SQL)
  })()
  db.transaction(() => {
    if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 9').get()) db.exec(ARCHIVE_SQL)
  })()
  db.transaction(() => {
    if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 10').get()) migrateSourceExclusions(db)
  })()
  db.transaction(() => { if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 11').get()) migrateSkipArchived(db) })()
  db.transaction(() => { if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 12').get()) migrateDocCategory(db) })()
  db.transaction(() => { if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = 13').get()) migrateDocRoleLocked(db) })()
}
