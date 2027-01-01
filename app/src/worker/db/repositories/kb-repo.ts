import { DEFAULT_EXCLUDE_RULES } from '../../../shared/source-exclusions'
import fs from 'node:fs'
import { scopeOf, type Placement } from '../../../shared/knowledge-library'
import { productBoundary } from '../project-boundary'
import { buildIgnoreFilter } from '../../ingestion/source-exclusions'
import type Database from 'better-sqlite3'
import type {
  CatalogedFile,
  ConflictMergeDraft,
  ConflictMode,
  ConflictRecord,
  ConflictStatus,
  DataSource,
  FileDocRole,
  KnowledgeCard,
  KnowledgeCardStatus,
  KnowledgeCardType,
  KnowledgeTier,
  PersonalProfile,
  SourceStats,
  WatchMode
} from '../../../shared/types/domain'
import { buildFtsMatchQuery, tokenizeCjkForFts } from '../fts'
import { genId, nowIso, safeJsonParse, sha256Text } from '../utils'

export function classifyDocumentCategory(relPath: string, docReason = ''): string {
  const text = `${relPath} ${docReason}`.toLowerCase()
  if (/蓝图|blueprint|总体方案|架构方案|汇报/.test(text)) return '蓝图方案'
  if (/详细设计|技术设计|架构设计|概要设计|系统设计|design/.test(text)) return '详细设计'
  if (/需求|prd|规格|srs|业务需求|调研问卷|差异分析/.test(text)) return '需求规格'
  if (/接口|api|报文|字段映射|表结构|schema|数据字典/.test(text)) return '接口与数据'
  if (/计划|排期|里程碑|甘特|wbs|投入明细|进度/.test(text)) return '项目计划'
  if (/纪要|访谈|会议|沟通|评审|决策/.test(text)) return '会议纪要'
  if (/测试|验收|uat|用例|缺陷|验证方案/.test(text)) return '测试与验收'
  if (/报价|评估|人日|工作量|预算|合同/.test(text)) return '工作量评估'
  if (/手册|培训|操作指南|运维|上线|切流/.test(text)) return '手册与培训'
  return '核心文档'
}

export interface ScopedSearchOptions {
  query: string
  scope: 'project' | 'product' | 'personal' | 'all'
  projectId?: string | null
  productId?: string | null
  cardType?: KnowledgeCardType | null
  limit?: number
}

const fileCardIds = `
  SELECT s.card_id FROM knowledge_card_sources s WHERE s.raw_file_id=rf.id AND s.file_hash=rf.sha256
  UNION SELECT k.id FROM knowledge_cards k WHERE k.raw_file_id=rf.id AND NOT EXISTS
    (SELECT 1 FROM knowledge_card_sources sc WHERE sc.card_id=k.id AND sc.raw_file_id=rf.id)
`
const cardCountSql = `(SELECT COUNT(*) FROM knowledge_cards kc WHERE kc.id IN (${fileCardIds})
  AND kc.status IN ('active','pending_review'))`
const activeCardCountSql = `(SELECT COUNT(*) FROM knowledge_cards kc WHERE kc.id IN (${fileCardIds})
  AND kc.status='active')`

export class KnowledgeRepository {
  constructor(private db: Database.Database) {}

  // Only expose directory names. A project may also borrow its own product's vocabulary.
  catalogPaths(owner: Pick<KnowledgeCard, 'tier' | 'projectId' | 'productId'>, associatedProduct?: string | null, curatedOnly = false) {
    const scopes = [scopeOf(owner)]
    if (owner.tier === 'project' && associatedProduct) scopes.push('product:' + associatedProduct)
    const names = new Set<string>()
    const folders = this.db.prepare('SELECT path FROM knowledge_folders WHERE scope=?').pluck()
    const refs = scopes.some(s => s.startsWith('product:')) ? this.referenceFiles() : null
    for (const scope of scopes) {
      for (const name of folders.all(scope)) names.add(String(name))
      const [tier, id] = scope.split(':')
      const filter = tier === 'project' ? 'AND k.project_id=?' : tier === 'product' ? 'AND k.product_id=?' : ''
      const rows = this.db.prepare(`SELECT k.raw_file_id, json_extract(m.detail_json,'$.path') AS path
        FROM knowledge_cards k JOIN knowledge_placements m ON m.card_id=k.id
        WHERE k.status='active' AND k.tier=? ${filter}
        AND (json_extract(m.detail_json,'$.method')!='local' OR ?=0)
        ORDER BY m.updated_at DESC`).all(tier, ...(id ? [id] : []), Number(curatedOnly)) as {raw_file_id:string; path:string}[]
      for (const row of rows) if (!refs?.has(row.raw_file_id) && row.path !== '未分类') names.add(row.path)
    }
    return [...names]
  }

  savePlacement(id: string, data: Placement) {
    this.db.prepare(`INSERT INTO knowledge_placements(card_id,detail_json,updated_at) VALUES (?,?,?)
      ON CONFLICT(card_id) DO UPDATE SET detail_json=excluded.detail_json, updated_at=excluded.updated_at`)
      .run(id, JSON.stringify(data), nowIso())
  }

  // ==================== Data Sources ====================

  private readonly sourceSql = `SELECT ds.*, a.source_id AS mixed,
    (SELECT json_group_array(DISTINCT af.owner) FROM archive_files af JOIN raw_files rf ON rf.id=af.file_id
      WHERE rf.source_id=ds.id AND rf.is_removed=0 AND af.owner IS NOT NULL AND af.external=0 AND af.file_hash=rf.sha256) AS owners
    FROM data_sources ds LEFT JOIN archive_sources a ON a.source_id=ds.id`

  listSources(): DataSource[] {
    const rows = this.db
      .prepare(this.sourceSql + ' ORDER BY ds.created_at DESC')
      .all() as Array<Record<string, unknown>>
    return rows.map((r) => this.mapSource(r))
  }

  getSource(id: string): DataSource | null {
    const row = this.db.prepare(this.sourceSql + ' WHERE ds.id = ?').get(id) as
      | Record<string, unknown>
      | undefined
    return row ? this.mapSource(row) : null
  }

  createSource(input: {
    id?: string
    name: string
    rootPath: string
    tier: KnowledgeTier
    productId?: string | null
    projectId?: string | null
    recursive?: boolean
    includeExts?: string[]
    excludeRules?: string
    skipArchived?: boolean
    watchMode?: WatchMode
    autoApproveThreshold?: number | null
    stats?: SourceStats
    status?: string
    lastSyncAt?: string | null
  }): DataSource {
    const id = input.id || genId('src')
    const ts = nowIso()
    const productId = input.tier === 'product' ? input.productId ?? null : input.productId ?? null
    const projectId = input.tier === 'project' ? input.projectId ?? null : null
    const stats: SourceStats = input.stats || {
      docx: 0,
      xlsx: 0,
      pdf: 0,
      md: 0,
      txt: 0,
      code: 0,
      cardsCount: 0
    }

    this.db
      .prepare(
        `INSERT INTO data_sources
         (id, name, root_path, tier, product_id, project_id, recursive, include_exts_json,
          exclude_rules, skip_archived, watch_mode, auto_approve_threshold, status, stats_json, last_sync_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.name,
        input.rootPath,
        input.tier,
        productId,
        projectId,
        input.recursive === false ? 0 : 1,
        JSON.stringify(
          input.includeExts ?? ['docx', 'xlsx', 'xls', 'csv', 'pdf', 'md', 'txt', 'code', 'pptx', 'ppt']
        ),
        input.excludeRules ?? DEFAULT_EXCLUDE_RULES,
        input.skipArchived === false ? 0 : 1,
        input.watchMode ?? 'realtime',
        input.autoApproveThreshold ?? null,
        input.status ?? 'idle',
        JSON.stringify(stats),
        input.lastSyncAt ?? null,
        ts,
        ts
      )
    return this.getSource(id)!
  }

  setSkipArchived(id: string, skipArchived: boolean): DataSource {
    const result = this.db.prepare('UPDATE data_sources SET skip_archived=?, updated_at=? WHERE id=?')
      .run(Number(skipArchived), nowIso(), id)
    if (!result.changes) throw new Error('资料源不存在')
    return this.getSource(id)!
  }

  updateSourceSyncState(id: string, status: string, stats: SourceStats): void {
    const ts = nowIso()
    this.db
      .prepare(
        `UPDATE data_sources
         SET status = ?, stats_json = ?, last_sync_at = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(status, JSON.stringify(stats), ts, ts, id)
  }

  removeSource(id: string): void {
    // Mark cards from this source as source_removed so historical snapshots stay intact
    // while removing them from future retrieval candidates (Redline R4)
    const tx = this.db.transaction(() => {
      const cardIds = this.db
        .prepare(
          `SELECT kc.id,kc.raw_file_id FROM knowledge_cards kc
           INNER JOIN raw_files rf ON kc.raw_file_id = rf.id
           WHERE rf.source_id = ? AND kc.status = 'active'`
        )
        .all(id) as Array<{ id: string; raw_file_id: string }>

      const upd = this.db.prepare(
        `UPDATE knowledge_cards SET status = 'source_removed', updated_at = ? WHERE id = ?`
      )
      const ts = nowIso()
      for (const c of cardIds) {
        if (!this.retainOtherSource(c.id, c.raw_file_id, id)) upd.run(ts, c.id)
      }
      this.db.prepare('DELETE FROM data_sources WHERE id = ?').run(id)
    })
    tx()
  }

  // ==================== Raw Files & Chunks ====================

  getRawFilesBySource(sourceId: string): Array<{
    id: string
    sourceId: string
    relPath: string
    absPath: string
    ext: string
    fileSize: number
    mtimeMs: number
    sha256: string
    parserVersion: number
    parseStatus: string
    isRemoved: boolean
    docRole: FileDocRole
    docRoleLocked: boolean
    importanceScore: number
    docReason: string
    curated: boolean
  }> {
    const rows = this.db
      .prepare('SELECT * FROM raw_files WHERE source_id = ?')
      .all(sourceId) as Array<Record<string, unknown>>
    return rows.map((r) => ({
      id: String(r.id),
      sourceId: String(r.source_id),
      relPath: String(r.rel_path),
      absPath: String(r.abs_path),
      ext: String(r.ext),
      fileSize: Number(r.file_size),
      mtimeMs: Number(r.mtime_ms),
      sha256: String(r.sha256),
      parserVersion: Number(r.parser_version),
      parseStatus: String(r.parse_status),
      isRemoved: Boolean(r.is_removed),
      docRole: (r.doc_role as FileDocRole) || 'reference',
      docRoleLocked: Boolean(r.doc_role_locked),
      importanceScore: Number(r.importance_score ?? 50),
      docReason: String(r.doc_reason ?? ''),
      curated: Boolean(r.curated)
    }))
  }

  private catalogEntries(rows: Record<string, unknown>[], includeHistorical = false) {
    const sources = this.listSources()
    const match = productBoundary(sources)
    // Exclusions can change without another scan. Keep old card anchors readable
    // while omitting excluded files from the catalog and key document lists.
    const filters = new Map(sources.map(s => [s.id, buildIgnoreFilter(s.excludeRules, s.skipArchived)]))
    return rows.filter(row => includeHistorical ||
      !filters.get(String(row.source_id))?.ignores(String(row.rel_path))).map(row => {
      const f = this.mapCatalogedRow(row)
      const projectReference = match(f.sourceId, f.absPath, f.relPath)
      return projectReference ? { ...f, projectReference } : f
    })
  }

  referenceFiles() {
    const match = productBoundary(this.listSources(), true)
    const refs = new Map<string, NonNullable<CatalogedFile['projectReference']>>()
    const files = this.db.prepare(`SELECT DISTINCT r.id,r.source_id,r.abs_path,r.rel_path FROM raw_files r
      JOIN knowledge_cards k ON k.raw_file_id=r.id WHERE k.tier='product' AND k.status IN ('active','pending_review')`)
      .all() as {id:string; source_id:string; abs_path:string; rel_path:string}[]
    for (const f of files) {
      const ref = match(f.source_id, f.abs_path, f.rel_path)
      if (ref) refs.set(f.id, ref)
    }
    return refs
  }

  countSourceCards(sourceId: string) {
    const match = productBoundary(this.listSources())
    const rows = this.db.prepare(`SELECT rf.abs_path,rf.rel_path,k.id FROM raw_files rf
      JOIN knowledge_cards k ON k.id IN (${fileCardIds})
      WHERE rf.source_id=? AND rf.is_removed=0 AND k.status IN ('active','pending_review')`)
      .all(sourceId) as { id: string; abs_path: string; rel_path: string }[]
    return new Set(rows.filter(r => !match(sourceId, r.abs_path, r.rel_path)).map(r => r.id)).size
  }

  listCatalogedFiles(sourceId: string): CatalogedFile[] {
    const rows = this.db
      .prepare(
        `SELECT rf.*,
                ds.name AS source_name,
                ds.project_id AS source_project_id,
                ${cardCountSql} AS card_count,
                ${activeCardCountSql} AS active_card_count
         FROM raw_files rf
         JOIN data_sources ds ON ds.id = rf.source_id
         WHERE rf.source_id = ? AND rf.is_removed = 0
         ORDER BY
           CASE rf.doc_role WHEN 'key' THEN 0 WHEN 'reference' THEN 1 ELSE 2 END,
           rf.importance_score DESC,
           rf.rel_path ASC`
      )
      .all(sourceId) as Array<Record<string, unknown>>
    return this.catalogEntries(rows)
  }

  getCatalogedFileById(rawFileId: string): CatalogedFile | null {
    const row = this.db
      .prepare(
        `SELECT rf.*,
                ds.name AS source_name,
                ds.project_id AS source_project_id,
                ${cardCountSql} AS card_count,
                ${activeCardCountSql} AS active_card_count
         FROM raw_files rf
         JOIN data_sources ds ON ds.id = rf.source_id
         WHERE rf.id = ?`
      )
      .get(rawFileId) as Record<string, unknown> | undefined
    return row ? this.catalogEntries([row], true)[0] : null
  }

  // A saved link or a focused Q&A session can outlive a scan, reassignment or nested mount.
  assertReadableVersion(file: Pick<CatalogedFile, 'id' | 'sourceId' | 'absPath' | 'relPath' | 'fileSize' | 'mtimeMs'>) {
    const route = this.db.prepare(`SELECT af.owner FROM archive_sources a
      LEFT JOIN raw_files rf ON rf.source_id=a.source_id AND rf.id=? AND rf.is_removed=0 AND rf.parse_status='parsed'
      LEFT JOIN archive_files af ON af.file_id=rf.id AND af.file_hash=rf.sha256 AND af.external=0
      WHERE a.source_id=?`).get(file.id, file.sourceId) as { owner: string | null } | undefined
    if (!route) return
    if (!route.owner || productBoundary(this.listSources())(file.sourceId, file.absPath, file.relPath)) {
      throw new Error('请在「整理与提炼」中确认当前版本的归属')
    }
    const stat = fs.statSync(file.absPath, { throwIfNoEntry: false })
    if (!stat || stat.size !== file.fileSize || Math.floor(stat.mtimeMs) !== file.mtimeMs) {
      throw new Error('原件已变化，请重新扫描后确认')
    }
  }

  /** Shared row loader for the key-document panel: normal key view or the demoted/dismissed view. */
  private loadKeyDocRows(demotedOnly: boolean, filter?: {
    projectId?: string
    sourceId?: string
    includeReference?: boolean
  }): CatalogedFile[] {
    const conds = ['rf.is_removed = 0', "(a.source_id IS NULL OR (af.owner IS NOT NULL AND rf.parse_status='parsed'))"]
    const params: unknown[] = []
    conds.push(demotedOnly
      ? "rf.doc_role IN ('reference', 'noise') AND rf.doc_role_locked = 1"
      : filter?.includeReference ? "rf.doc_role IN ('key', 'reference')" : "rf.doc_role='key'")
    if (filter?.projectId) {
      conds.push(`(
        (a.source_id IS NULL AND (ds.project_id=? OR (ds.tier='product' AND ds.product_id=(
          SELECT product_id FROM projects WHERE id=? AND line='产品'))))
        OR af.owner='project:'||?
        OR af.owner='product:'||(SELECT product_id FROM projects WHERE id=? AND line='产品')
        OR (af.owner='product:'||(SELECT product_id FROM projects WHERE id=?)
          AND EXISTS (SELECT 1 FROM json_each(af.refs) WHERE value='project:'||?))
      )`)
      params.push(...Array(6).fill(filter.projectId))
    }
    if (filter?.sourceId) {
      conds.push('rf.source_id = ?')
      params.push(filter.sourceId)
    }
    const rows = this.db
      .prepare(
        `SELECT rf.*,
                ds.name AS source_name,
                CASE WHEN a.source_id IS NULL THEN ds.project_id WHEN af.owner LIKE 'project:%' THEN substr(af.owner,9) END AS source_project_id,
                af.owner, af.refs,
                ${cardCountSql} AS card_count,
                ${activeCardCountSql} AS active_card_count
         FROM raw_files rf
         JOIN data_sources ds ON ds.id = rf.source_id
         LEFT JOIN archive_sources a ON a.source_id=ds.id
         LEFT JOIN archive_files af ON af.file_id=rf.id AND af.file_hash=rf.sha256 AND af.external=0
         WHERE ${conds.join(' AND ')}
         ORDER BY
           CASE rf.doc_role WHEN 'key' THEN 0 ELSE 1 END,
           rf.importance_score DESC,
           rf.rel_path ASC`
      )
      .all(...params) as Array<Record<string, unknown>>
    const referenced = new Set(rows.filter(r => filter?.projectId &&
      safeJsonParse<string[]>(String(r.refs || '[]'), []).includes('project:' + filter.projectId)).map(r => String(r.id)))
    return this.catalogEntries(rows).filter(f => !f.projectReference)
      .map(f => referenced.has(f.id) ? { ...f, referenced: true } : f)
  }

  listKeyDocuments(filter?: {
    projectId?: string
    sourceId?: string
    includeReference?: boolean
  }): CatalogedFile[] {
    return this.loadKeyDocRows(false, filter)
  }

  /** Demoted (非关键) and dismissed (已舍弃) rows the user manually locked, for finding & restoring. */
  listDemotedDocuments(filter?: {
    projectId?: string
    sourceId?: string
  }): CatalogedFile[] {
    return this.loadKeyDocRows(true, filter)
  }

  getFileChunksWithMeta(
    rawFileId: string
  ): Array<{ id: string; chunkIndex: number; originAnchor: string; content: string }> {
    const rows = this.db
      .prepare(
        `SELECT id, chunk_index, origin_anchor, content
         FROM file_chunks
         WHERE raw_file_id = ?
         ORDER BY chunk_index ASC`
      )
      .all(rawFileId) as Array<Record<string, unknown>>
    return rows.map((r) => ({
      id: String(r.id),
      chunkIndex: Number(r.chunk_index),
      originAnchor: String(r.origin_anchor || ''),
      content: String(r.content || '')
    }))
  }

  private mapCatalogedRow(r: Record<string, unknown>): CatalogedFile {
    const relPath = String(r.rel_path)
    const docReason = String(r.doc_reason ?? '')
    const storedCategory = String(r.doc_category ?? '')
    const method = String(r.doc_category_method ?? '')
    return {
      id: String(r.id),
      sourceId: String(r.source_id),
      relPath,
      absPath: String(r.abs_path),
      ext: String(r.ext),
      fileSize: Number(r.file_size),
      mtimeMs: Number(r.mtime_ms),
      parseStatus: String(r.parse_status),
      isRemoved: Boolean(r.is_removed),
      docRole: (r.doc_role as FileDocRole) || 'reference',
      docRoleLocked: Boolean(r.doc_role_locked),
      importanceScore: Number(r.importance_score ?? 50),
      docReason,
      curated: Boolean(r.curated),
      cardCount: Number(r.card_count ?? 0),
      activeCardCount: Number(r.active_card_count ?? 0),
      // An empty stored value keeps the on-the-fly rule fallback, so legacy
      // rows and existing snapshots behave exactly as before this column.
      docCategory: storedCategory || classifyDocumentCategory(relPath, docReason),
      ...(method ? { docCategoryMethod: method as 'rule' | 'ai' | 'manual' } : {}),
      ...(r.owner ? { owner: String(r.owner) } : {}),
      sourceName: r.source_name ? String(r.source_name) : undefined,
      projectId: r.source_project_id ? String(r.source_project_id) : null
    }
  }

  /**
   * Persists a document business-role classification. Scan-time AI results may
   * only fill rows without a stored category; AI-confirmed or manually adjusted
   * rows are never silently overwritten here (use applyDocCategories for that).
   */
  setDocCategory(rawFileId: string, category: string, method: 'rule' | 'ai'): void {
    this.db
      .prepare(
        `UPDATE raw_files SET doc_category=?, doc_category_method=?
         WHERE id=? AND doc_category_method NOT IN ('ai','manual') AND doc_category_confirmed=0`
      )
      .run(category, method, rawFileId)
  }

  /** Applies confirmed proposals (AI batch confirmed by the user, or manual edits). */
  applyDocCategories(items: Array<{ id: string; category: string; method: 'ai' | 'manual' }>): number {
    let updated = 0
    this.db.transaction(() => {
      for (const item of items) {
        const res = this.db
          .prepare('UPDATE raw_files SET doc_category=?, doc_category_method=?, doc_category_confirmed=1 WHERE id=?')
          .run(item.category, item.method, item.id)
        updated += Number(res.changes)
      }
    })()
    return updated
  }

  markRawFileCurated(rawFileId: string, curated = true): void {
    this.db
      .prepare('UPDATE raw_files SET curated = ? WHERE id = ?')
      .run(curated ? 1 : 0, rawFileId)
  }

  /**
   * Manual doc-role correction (设为非关键 / 舍弃 / 恢复为关键文档). Every touched row is
   * locked (doc_role_locked=1) so later scans and AI classification keep this decision.
   * `reference` keeps linked cards untouched; `noise` optionally archives the file's
   * active knowledge cards (FTS rows removed alongside, mirroring the reject flow).
   */
  updateDocRoles(input: {
    rawFileIds: string[]
    docRole: FileDocRole
    archiveCards?: boolean
  }): { updated: number; archivedCards: number } {
    const reasons: Record<FileDocRole, string> = {
      key: '人工恢复为关键文档（已锁定，扫描与 AI 不再重新分级）',
      reference: '人工设为非关键（已锁定，扫描与 AI 不再重新分级）',
      noise: '人工舍弃（已锁定，扫描与 AI 不再重新分级）'
    }
    const ts = nowIso()
    return this.db.transaction(() => {
      const upd = this.db
        .prepare('UPDATE raw_files SET doc_role=?, doc_role_locked=1, doc_reason=? WHERE id=? AND is_removed=0')
      let updated = 0
      for (const id of input.rawFileIds) {
        updated += Number(upd.run(input.docRole, reasons[input.docRole], id).changes)
      }
      let archivedCards = 0
      if (input.docRole === 'noise' && input.archiveCards && input.rawFileIds.length) {
        const ph = input.rawFileIds.map(() => '?').join(',')
        const cards = this.db
          .prepare(
            `SELECT id FROM knowledge_cards WHERE status='active' AND (raw_file_id IN (${ph}) OR id IN
             (SELECT s.card_id FROM knowledge_card_sources s WHERE s.raw_file_id IN (${ph})))`
          )
          .all(...input.rawFileIds, ...input.rawFileIds) as Array<{ id: string }>
        const archive = this.db.prepare(
          "UPDATE knowledge_cards SET status='archived', version_label='随文档舍弃下线', updated_at=? WHERE id=? AND status='active'"
        )
        const delFts = this.db.prepare('DELETE FROM knowledge_cards_fts WHERE card_id = ?')
        for (const c of cards) {
          if (archive.run(ts, c.id).changes > 0) {
            delFts.run(c.id)
            archivedCards++
          }
        }
      }
      return { updated, archivedCards }
    })()
  }

  upsertRawFile(input: {
    id?: string
    sourceId: string
    relPath: string
    absPath: string
    ext: string
    fileSize: number
    mtimeMs: number
    sha256: string
    parserVersion?: number
    parseStatus: 'pending' | 'parsed' | 'failed' | 'skipped'
    errorMsg?: string | null
    docRole?: FileDocRole
    importanceScore?: number
    docReason?: string
    curated?: boolean
  }): string {
    const existing = this.db
      .prepare(
        'SELECT id, curated, sha256, doc_role, doc_role_locked, importance_score, doc_reason, doc_category, doc_category_method, doc_category_confirmed FROM raw_files WHERE source_id = ? AND rel_path = ?'
      )
      .get(input.sourceId, input.relPath) as {
      id: string
      curated: number
      sha256: string
      doc_role: string
      doc_role_locked: number
      importance_score: number
      doc_reason: string
      doc_category: string
      doc_category_method: string
      doc_category_confirmed: number
    } | undefined

    const id = existing?.id || input.id || genId('rf')
    const ts = nowIso()
    // Content changed means the business role may have changed too. Reset the
    // stored classification so scan-time AI (or rules) can re-classify it.
    const shaChanged = Boolean(existing && existing.sha256 !== input.sha256)
    // A manual doc-role decision survives re-scans: keep role, score and reason
    // while hash/mtime/chunks metadata still updates normally.
    const roleLocked = Boolean(existing?.doc_role_locked)
    const nextDocRole = roleLocked ? (existing!.doc_role as FileDocRole) : input.docRole ?? 'reference'
    const nextScore = roleLocked ? Number(existing!.importance_score) : input.importanceScore ?? 50
    const nextReason = roleLocked ? String(existing!.doc_reason ?? '') : input.docReason ?? ''

    if (existing) {
      this.db
        .prepare(
          `UPDATE raw_files
           SET abs_path = ?, ext = ?, file_size = ?, mtime_ms = ?, sha256 = ?,
               parser_version = ?, parse_status = ?, error_msg = ?, is_removed = 0,
               doc_role = ?, importance_score = ?, doc_reason = ?, curated = ?, last_parsed_at = ?,
               doc_category = ?, doc_category_method = ?, doc_category_confirmed = ?
           WHERE id = ?`
        )
        .run(
          input.absPath,
          input.ext,
          input.fileSize,
          input.mtimeMs,
          input.sha256,
          input.parserVersion ?? 1,
          input.parseStatus,
          input.errorMsg ?? null,
          nextDocRole,
          nextScore,
          nextReason,
          input.curated !== undefined ? (input.curated ? 1 : 0) : existing.sha256 === input.sha256 ? existing.curated : 0,
          ts,
          shaChanged ? '' : existing.doc_category,
          shaChanged ? '' : existing.doc_category_method,
          shaChanged ? 0 : existing.doc_category_confirmed,
          id
        )
    } else {
      this.db
        .prepare(
          `INSERT INTO raw_files
           (id, source_id, rel_path, abs_path, ext, file_size, mtime_ms, sha256,
            parser_version, parse_status, error_msg, is_removed, doc_role, importance_score, doc_reason, curated, last_parsed_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          input.sourceId,
          input.relPath,
          input.absPath,
          input.ext,
          input.fileSize,
          input.mtimeMs,
          input.sha256,
          input.parserVersion ?? 1,
          input.parseStatus,
          input.errorMsg ?? null,
          input.docRole ?? 'reference',
          input.importanceScore ?? 50,
          input.docReason ?? '',
          input.curated ? 1 : 0,
          ts
        )
    }
    return id
  }

  relocateRawFile(id: string, absPath: string, relPath: string) {
    this.db.transaction(() => {
      this.db.prepare('UPDATE raw_files SET abs_path=?, rel_path=? WHERE id=?').run(absPath, relPath, id)
      const rows = this.db.prepare('SELECT id, title, content, origin_anchor FROM knowledge_cards WHERE raw_file_id=?')
        .all(id) as {id: string; title: string; content: string; origin_anchor: string}[]
      for (const row of rows) {
        const label = relPath.split('/').pop()! + (row.origin_anchor ? ' · ' + row.origin_anchor : '')
        this.db.prepare('UPDATE knowledge_cards SET origin_label=? WHERE id=?').run(label, row.id)
        this.upsertFts(row.id, row.title, row.content, label)
      }
    })()
  }

  markRawFileRemoved(rawFileId: string): void {
    const ts = nowIso()
    const tx = this.db.transaction(() => {
      const cards = this.db.prepare("SELECT id FROM knowledge_cards WHERE raw_file_id=? AND status='active'").all(rawFileId) as { id:string }[]
      for (const c of cards) this.retainOtherSource(c.id, rawFileId)
      this.db.prepare('UPDATE raw_files SET is_removed = 1 WHERE id = ?').run(rawFileId)
      this.db
        .prepare(
          `UPDATE knowledge_cards
           SET status = 'source_removed', updated_at = ?
           WHERE raw_file_id = ? AND status = 'active'`
        )
        .run(ts, rawFileId)
    })
    tx()
  }

  retainOtherSource(cardId: string, fileId: string, removingSource?: string) {
    const alternate = this.db.prepare(`SELECT r.id,r.rel_path,s.anchor FROM knowledge_card_sources s
      JOIN raw_files r ON r.id=s.raw_file_id AND r.sha256=s.file_hash
      WHERE s.card_id=? AND r.id<>? AND r.is_removed=0 AND r.source_id<>? LIMIT 1`)
      .get(cardId, fileId, removingSource || '') as {id:string; rel_path:string; anchor:string} | undefined
    if (!alternate) return false
    const label = alternate.rel_path.split(/[\\/]/).pop() + (alternate.anchor ? ' · ' + alternate.anchor : '')
    this.db.prepare('UPDATE knowledge_cards SET raw_file_id=?,origin_anchor=?,origin_label=? WHERE id=?')
      .run(alternate.id, alternate.anchor, label, cardId)
    const card = this.getCard(cardId)!
    this.upsertFts(cardId, card.title, card.content, label)
    return true
  }

  extractionCandidates(scope: Pick<DataSource, 'tier' | 'productId' | 'projectId'>) {
    const rows = this.db.prepare(`SELECT k.* FROM knowledge_cards k
      WHERE k.tier=? AND k.project_id IS ? AND (k.tier='project' OR k.product_id IS ?)
      AND (k.status='active' OR (k.status='pending_review' AND EXISTS
        (SELECT 1 FROM conflict_records cf WHERE cf.new_card_id=k.id AND cf.status='open')))
      ORDER BY k.status, k.updated_at DESC`).all(scope.tier, scope.projectId, scope.productId)
    const refs = scope.tier === 'product' ? this.referenceFiles() : null
    return (rows as Record<string, unknown>[]).map((r) => this.mapCard(r)).filter(c => !refs?.has(c.rawFileId || ''))
  }

  fileMatches(scope: DataSource, hash: string) {
    if (!hash) return []
    // Choose one matching document, not the union of all legacy copies.
    const rows = this.db.prepare(`SELECT k.id,k.title,k.raw_file_id AS primaryId,s.raw_file_id AS fileId,s.anchor,r.rel_path AS path
      FROM knowledge_card_sources s JOIN raw_files r ON r.id=s.raw_file_id AND r.sha256=s.file_hash
      JOIN knowledge_cards k ON k.id=s.card_id
      WHERE s.file_hash=? AND r.is_removed=0 AND r.curated=1
        AND k.tier=? AND k.project_id IS ? AND (k.tier='project' OR k.product_id IS ?)
        AND (k.status='active' OR EXISTS (SELECT 1 FROM conflict_records cf
          WHERE cf.new_card_id=k.id AND cf.status IN ('open','resolved_keep_old','resolved_todo','resolved_merge')))
      ORDER BY r.id`).all(hash, scope.tier, scope.projectId, scope.productId) as
        { id: string; title: string; primaryId: string; fileId: string; path: string; anchor: string }[]
    const refs = scope.tier === 'product' ? this.referenceFiles() : null
    const usable = rows.filter(r => !refs?.has(r.fileId) && !refs?.has(r.primaryId))
    return usable.filter(r => r.fileId === usable[0].fileId)
  }

  linkCardSource(cardId: string, fileId: string, hash: string, anchor: string) {
    this.db.prepare(`INSERT INTO knowledge_card_sources(card_id,raw_file_id,file_hash,anchor) VALUES (?,?,?,?)
      ON CONFLICT(card_id,raw_file_id) DO UPDATE SET file_hash=excluded.file_hash,anchor=excluded.anchor`)
      .run(cardId, fileId, hash, anchor)
  }

  getSlideResults(fileId: string, scope: string, digest: string) {
    const row = this.db.prepare('SELECT links_json FROM slide_batches WHERE raw_file_id=? AND scope=? AND digest=?')
      .pluck().get(fileId, scope, digest)
    return row ? safeJsonParse<Array<{ id: string; anchor: string }>>(String(row), []) : null
  }

  saveSlideResults(fileId: string, scope: string, digest: string, links: { id: string; anchor: string }[]) {
    this.db.prepare(`INSERT OR REPLACE INTO slide_batches(raw_file_id,scope,digest,links_json)
      VALUES (?,?,?,?)`).run(fileId, scope, digest, JSON.stringify(links))
  }

  saveExtraction<T>(fileId: string, hash: string, write: () => T) {
    return this.db.transaction(() => {
      if (!this.db.prepare('SELECT 1 FROM raw_files WHERE id=? AND sha256=? AND is_removed=0').get(fileId, hash)) {
        throw new Error('提炼期间文件发生变化，请刷新目录后重试')
      }
      const result = write()
      this.markRawFileCurated(fileId)
      return result
    })()
  }

  replaceFileChunks(
    rawFileId: string,
    chunks: Array<{ originAnchor: string; content: string; tokenCount: number; sha256: string }>
  ): void {
    const tx = this.db.transaction(() => {
      this.db.prepare('DELETE FROM file_chunks WHERE raw_file_id = ?').run(rawFileId)
      const stmt = this.db.prepare(
        `INSERT INTO file_chunks (id, raw_file_id, chunk_index, origin_anchor, content, token_count, sha256)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      chunks.forEach((c, idx) => {
        stmt.run(genId('chk'), rawFileId, idx, c.originAnchor, c.content, c.tokenCount, c.sha256)
      })
    })
    tx()
  }

  // ==================== Knowledge Cards & Strict 3-Tier Isolation ====================

  createCard(input: {
    id?: string
    tier: KnowledgeTier
    productId?: string | null
    projectId?: string | null
    rawFileId?: string | null
    cardType: KnowledgeCardType
    status?: KnowledgeCardStatus
    title: string
    content: string
    originLabel: string
    originAnchor?: string
    versionLabel?: string
    confidence?: number
    applicableCondition?: string | null
    promotedFromCardId?: string | null
    usedCount?: number
  }): KnowledgeCard {
    const id = input.id || genId('k')
    const ts = nowIso()
    const projectId = input.tier === 'project' ? input.projectId ?? null : null
    const productId = input.tier === 'product' ? input.productId ?? null : input.productId ?? null

    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO knowledge_cards
           (id, tier, product_id, project_id, raw_file_id, card_type, status, title, content,
            origin_label, origin_anchor, version_label, confidence, applicable_condition,
            superseded_by, promoted_from_card_id, used_count, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)`
        )
        .run(
          id,
          input.tier,
          productId,
          projectId,
          input.rawFileId ?? null,
          input.cardType,
          input.status ?? 'pending_review',
          input.title,
          input.content,
          input.originLabel,
          input.originAnchor ?? '',
          input.versionLabel ?? 'V1.0',
          input.confidence ?? 90,
          input.applicableCondition ?? null,
          input.promotedFromCardId ?? null,
          input.usedCount ?? 0,
          ts,
          ts
        )
      this.upsertFts(id, input.title, input.content, input.originLabel)
    })
    tx()
    return this.getCard(id)!
  }

  getCard(id: string): KnowledgeCard | null {
    const row = this.db.prepare('SELECT * FROM knowledge_cards WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined
    if (!row) return null
    const card = this.mapCard(row)
    if (card.tier === 'product' && card.rawFileId) {
      const f = this.db.prepare('SELECT source_id,abs_path,rel_path FROM raw_files WHERE id=?')
        .get(card.rawFileId) as { source_id: string; abs_path: string; rel_path: string } | undefined
      const ref = f && productBoundary(this.listSources(), true)(f.source_id, f.abs_path, f.rel_path)
      if (ref) return { ...card, projectReference: ref }
    }
    return card
  }

  updateCard(
    id: string,
    patch: Partial<{
      title: string
      content: string
      cardType: KnowledgeCardType
      status: KnowledgeCardStatus
      versionLabel: string
      applicableCondition: string | null
      supersededBy: string | null
    }>
  ): KnowledgeCard {
    const cur = this.getCard(id)
    if (!cur) throw new Error(`知识卡片不存在: ${id}`)
    const ts = nowIso()
    const nextTitle = patch.title ?? cur.title
    const nextContent = patch.content ?? cur.content

    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE knowledge_cards
           SET title = ?, content = ?, card_type = ?, status = ?, version_label = ?,
               applicable_condition = ?, superseded_by = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(
          nextTitle,
          nextContent,
          patch.cardType ?? cur.cardType,
          patch.status ?? cur.status,
          patch.versionLabel ?? cur.versionLabel,
          patch.applicableCondition !== undefined
            ? patch.applicableCondition
            : cur.applicableCondition,
          patch.supersededBy !== undefined ? patch.supersededBy : cur.supersededBy,
          ts,
          id
        )
      if (nextTitle !== cur.title || nextContent !== cur.content ||
          (patch.applicableCondition !== undefined && patch.applicableCondition !== cur.applicableCondition)) {
        this.db.prepare(`UPDATE knowledge_placements SET detail_json =
          json_set(detail_json, '$.summary', '', '$.related', json('[]'), '$.reason', ''), updated_at = ?
          WHERE card_id = ?`).run(ts, id)
      }
      this.upsertFts(id, nextTitle, nextContent, cur.originLabel)
    })
    tx()
    return this.getCard(id)!
  }

  incrementUsedCount(cardIds: string[]): void {
    const stmt = this.db.prepare('UPDATE knowledge_cards SET used_count = used_count + 1 WHERE id = ?')
    const tx = this.db.transaction(() => {
      for (const id of cardIds) stmt.run(id)
    })
    tx()
  }

  listCards(filter?: {
    tier?: KnowledgeTier | 'all'
    projectId?: string | null
    productId?: string | null
    cardType?: KnowledgeCardType | 'all'
    status?: KnowledgeCardStatus
    search?: string
  }): KnowledgeCard[] {
    const clauses: string[] = []
    const params: unknown[] = []

    clauses.push('status = ?')
    params.push(filter?.status ?? 'active')

    if (filter?.tier && filter.tier !== 'all') {
      clauses.push('tier = ?')
      params.push(filter.tier)
    }
    if (filter?.projectId) {
      clauses.push('project_id = ?')
      params.push(filter.projectId)
    }
    if (filter?.productId) {
      clauses.push('product_id = ?')
      params.push(filter.productId)
    }
    if (filter?.cardType && filter.cardType !== 'all') {
      clauses.push('card_type = ?')
      params.push(filter.cardType)
    }
    if (filter?.search && filter.search.trim()) {
      const q = `%${filter.search.trim()}%`
      clauses.push('(title LIKE ? OR content LIKE ? OR origin_label LIKE ?)')
      params.push(q, q, q)
    }

    const sql = `SELECT * FROM knowledge_cards WHERE ${clauses.join(' AND ')} ORDER BY updated_at DESC`
    const rows = this.db.prepare(sql).all(...params) as Array<Record<string, unknown>>
    const refs = this.referenceFiles()
    return rows.map(r => {
      const card = this.mapCard(r)
      const ref = refs.get(card.rawFileId || '')
      return ref ? { ...card, projectReference: ref } : card
    })
  }

  /**
   * STRICT 3-TIER ISOLATION QUERY (Architecture Redline R2):
   * - scope='project': returns personal + product(productId) + project(projectId).
   *   NEVER returns cards from any other projectId!
   * - scope='product': returns personal + product(productId).
   * - scope='personal': returns personal only.
   * - scope='all': returns all active cards (only for explicit global drawer scope).
   */
  listCardsForScope(opts: {
    scope: 'project' | 'product' | 'personal' | 'all'
    projectId?: string | null
    productId?: string | null
  }): KnowledgeCard[] {
    const refs = this.referenceFiles()
    const eligible = (rows: Record<string, unknown>[]) => rows.map(r => this.mapCard(r)).filter(c => !refs.has(c.rawFileId || ''))
    if (opts.scope === 'personal') {
      const rows = this.db
        .prepare(
          `SELECT * FROM knowledge_cards
           WHERE status = 'active' AND tier = 'personal'
           ORDER BY used_count DESC, updated_at DESC`
        )
        .all() as Array<Record<string, unknown>>
      return eligible(rows)
    }

    if (opts.scope === 'product') {
      const rows = this.db
        .prepare(
          `SELECT * FROM knowledge_cards
           WHERE status = 'active'
             AND (tier = 'personal' OR (tier = 'product' AND (? IS NULL OR product_id = ?)))
           ORDER BY used_count DESC, updated_at DESC`
        )
        .all(opts.productId ?? null, opts.productId ?? null) as Array<Record<string, unknown>>
      return eligible(rows)
    }

    if (opts.scope === 'project') {
      if (!opts.projectId) {
        return this.listCardsForScope({ scope: 'personal' })
      }
      const rows = this.db
        .prepare(
          `SELECT * FROM knowledge_cards
           WHERE status = 'active'
             AND (
               tier = 'personal'
               OR (tier = 'product' AND (? IS NULL OR product_id = ?))
               OR (tier = 'project' AND project_id = ?)
             )
           ORDER BY
             CASE tier WHEN 'project' THEN 0 WHEN 'product' THEN 1 ELSE 2 END,
             used_count DESC, updated_at DESC`
        )
        .all(opts.productId ?? null, opts.productId ?? null, opts.projectId) as Array<
        Record<string, unknown>
      >
      return eligible(rows)
    }

    const rows = this.db
      .prepare(
        `SELECT * FROM knowledge_cards WHERE status = 'active' ORDER BY used_count DESC, updated_at DESC`
      )
      .all() as Array<Record<string, unknown>>
    return eligible(rows)
  }

  /**
   * FTS5 CJK Bigram search strictly constrained by 3-tier isolation predicates.
   */
  searchCardsScoped(opts: ScopedSearchOptions): Array<{ card: KnowledgeCard; score: number }> {
    const limit = opts.limit ?? 10
    const matchQuery = buildFtsMatchQuery(opts.query)

    if (!matchQuery) {
      return this.listCardsForScope(opts)
        .slice(0, limit)
        .map((card, i) => ({ card, score: 1 / (60 + i + 1) }))
    }

    const scopeParts: string[] = ["kc.status = 'active'"]
    const params: unknown[] = [matchQuery]

    if (opts.scope === 'personal') {
      scopeParts.push("kc.tier = 'personal'")
    } else if (opts.scope === 'product') {
      scopeParts.push("(kc.tier = 'personal' OR (kc.tier = 'product' AND (? IS NULL OR kc.product_id = ?)))")
      params.push(opts.productId ?? null, opts.productId ?? null)
    } else if (opts.scope === 'project') {
      if (!opts.projectId) {
        scopeParts.push("kc.tier = 'personal'")
      } else {
        scopeParts.push(
          "(kc.tier = 'personal' OR (kc.tier = 'product' AND (? IS NULL OR kc.product_id = ?)) OR (kc.tier = 'project' AND kc.project_id = ?))"
        )
        params.push(opts.productId ?? null, opts.productId ?? null, opts.projectId)
      }
    }

    if (opts.cardType) {
      scopeParts.push('kc.card_type = ?')
      params.push(opts.cardType)
    }

    const refs = this.referenceFiles()
    params.push(limit * 2 + refs.size)

    const sql = `
      SELECT kc.*, bm25(knowledge_cards_fts, 2.0, 1.0, 0.5) AS rank_score
      FROM knowledge_cards_fts fts
      INNER JOIN knowledge_cards kc ON kc.id = fts.card_id
      WHERE knowledge_cards_fts MATCH ?
        AND ${scopeParts.join(' AND ')}
      ORDER BY rank_score ASC
      LIMIT ?
    `

    const rows = this.db.prepare(sql).all(...params) as Array<Record<string, unknown>>
    const results = rows.map((r, idx) => {
      const card = this.mapCard(r)
      const tierWeight = card.tier === 'project' ? 0.008 : card.tier === 'product' ? 0.004 : 0.002
      const score = 1 / (60 + idx + 1) + tierWeight
      return { card, score }
    })

    // Sort by combined RRF + tier score descending
    results.sort((a, b) => b.score - a.score)
    return results.filter(r => !refs.has(r.card.rawFileId || '')).slice(0, limit)
  }

  listQueue(): KnowledgeCard[] {
    // Conflict candidates must not be approved or rejected as legacy queue items.
    const candidates = this.db.prepare(
      "SELECT new_card_id FROM conflict_records WHERE status = 'open'"
    ).all() as Array<{ new_card_id: string }>
    const ids = new Set(candidates.map((row) => row.new_card_id))
    return this.listCards({ status: 'pending_review' }).filter((card) => !ids.has(card.id))
  }

  reviewQueueItem(id: string, action: 'approve' | 'reject', edit?: { title?: string; content?: string }): KnowledgeCard {
    return this.updateCard(id, {
      title: edit?.title,
      content: edit?.content,
      status: action === 'approve' ? 'active' : 'rejected',
      versionLabel: action === 'approve' ? '复核确认' : '已驳回'
    })
  }

  batchApproveQueue(ids?: string[]): number {
    const queue = this.listQueue()
    const targetIds = ids && ids.length > 0 ? ids : queue.map((q) => q.id)
    const ts = nowIso()
    const stmt = this.db.prepare(
      `UPDATE knowledge_cards
       SET status = 'active', version_label = '批量复核确认', updated_at = ?
       WHERE id = ? AND status = 'pending_review'`
    )
    let count = 0
    const tx = this.db.transaction(() => {
      for (const id of targetIds) {
        const res = stmt.run(ts, id)
        count += res.changes
      }
    })
    tx()
    return count
  }

  batchRejectQueue(ids?: string[]): number {
    const queue = this.listQueue()
    const targetIds = ids && ids.length > 0 ? ids : queue.map((q) => q.id)
    const tx = this.db.transaction(() => {
      const delFts = this.db.prepare('DELETE FROM knowledge_cards_fts WHERE card_id = ?')
      const upd = this.db.prepare(
        `UPDATE knowledge_cards SET status = 'rejected', updated_at = ? WHERE id = ? AND status = 'pending_review'`
      )
      const ts = nowIso()
      let count = 0
      for (const id of targetIds) {
        const res = upd.run(ts, id)
        if (res.changes > 0) {
          delFts.run(id)
          count += res.changes
        }
      }
      return count
    })
    return tx()
  }

  getFileChunks(rawFileId: string): Array<{ originAnchor: string; content: string; tokenCount: number; sha256: string }> {
    const rows = this.db
      .prepare('SELECT origin_anchor, content, token_count, sha256 FROM file_chunks WHERE raw_file_id = ? ORDER BY chunk_index ASC')
      .all(rawFileId) as Array<Record<string, unknown>>
    return rows.map((r) => ({
      originAnchor: String(r.origin_anchor),
      content: String(r.content),
      tokenCount: Number(r.token_count),
      sha256: String(r.sha256)
    }))
  }

  // ==================== Conflicts ====================

  createConflict(input: {
    id?: string
    tier: KnowledgeTier
    projectId?: string | null
    productId?: string | null
    businessObject: string
    oldCardId: string
    newCardId: string
    aiAdvice: string
  }): ConflictRecord {
    const id = input.id || genId('cf')
    const ts = nowIso()
    this.db
      .prepare(
        `INSERT INTO conflict_records
         (id, tier, project_id, product_id, business_object, old_card_id, new_card_id, ai_advice, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)`
      )
      .run(
        id,
        input.tier,
        input.projectId ?? null,
        input.productId ?? null,
        input.businessObject,
        input.oldCardId,
        input.newCardId,
        input.aiAdvice,
        ts
      )
    return this.getConflict(id)!
  }

  getConflict(id: string): ConflictRecord | null {
    const r = this.db.prepare('SELECT * FROM conflict_records WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined
    return r ? this.mapConflict(r) : null
  }

  listConflicts(status: ConflictStatus | 'all' | 'resolved' = 'open'): ConflictRecord[] {
    if (status === 'resolved') {
      const history = this.db.prepare(
        "SELECT * FROM conflict_records WHERE status <> 'open' ORDER BY resolved_at DESC"
      ).all() as Array<Record<string, unknown>>
      return history.map((r) => this.mapConflict(r))
    }
    const sql =
      status === 'all'
        ? 'SELECT * FROM conflict_records ORDER BY created_at DESC'
        : 'SELECT * FROM conflict_records WHERE status = ? ORDER BY created_at DESC'
    const rows = (status === 'all' ? this.db.prepare(sql).all() : this.db.prepare(sql).all(status)) as Array<
      Record<string, unknown>
    >
    return rows.map((r) => this.mapConflict(r))
  }

  getOpenConflict(id: string) {
    const cf = this.getConflict(id)
    if (!cf || cf.status !== 'open') throw new Error('冲突已处理或不存在，请刷新后重试')
    const { oldCard, newCard } = cf
    if (!oldCard || !newCard || oldCard.status !== 'active' || newCard.status !== 'pending_review') {
      throw new Error('冲突卡片状态已变化，请重新核对')
    }
    // Ignore usage counters, which may change as the user reads other documents.
    const revision = sha256Text(JSON.stringify([oldCard, newCard].map((c) => [
      c.id, c.title, c.content, c.cardType, c.applicableCondition, c.updatedAt
    ])))
    return { cf, oldCard, newCard, revision }
  }

  resolveConflict(
    id: string,
    mode: ConflictMode,
    resolutionNote = '',
    draft?: ConflictMergeDraft
  ): ConflictRecord {
    const tx = this.db.transaction(() => {
      const { cf, oldCard, newCard, revision } = this.getOpenConflict(id)
      let successorId: string | undefined
      if (mode === 'keep_old') {
        this.updateCard(newCard.id, { status: 'rejected', versionLabel: '冲突裁决 · 保留旧版' })
      } else if (mode === 'merge') {
        if (!draft?.title.trim() || !draft.content.trim()) throw new Error('请先生成并核对整合稿')
        if (draft.revision !== revision) throw new Error('原文已变化，请重新生成整合稿')
        const merged = this.createCard({
          tier: cf.tier,
          projectId: cf.projectId,
          productId: cf.productId,
          cardType: newCard.cardType,
          status: 'active',
          title: draft.title.trim(),
          content: draft.content.trim(),
          originLabel: `AI 整合 · ${oldCard.originLabel} + ${newCard.originLabel}`,
          versionLabel: 'AI 整合 · 已确认',
          confidence: Math.min(oldCard.confidence, newCard.confidence)
        })
        successorId = merged.id
        this.updateCard(newCard.id, {
          status: 'archived', supersededBy: merged.id, versionLabel: '整合前候选新版'
        })
      } else if (mode === 'replace') {
        successorId = newCard.id
        this.updateCard(newCard.id, { status: 'active', versionLabel: '冲突裁决生效' })
      } else if (mode === 'coexist') {
        this.updateCard(newCard.id, {
          status: 'active',
          applicableCondition: resolutionNote || '并存保留（按适用条件区分）'
        })
      }
      if (successorId) {
        this.updateCard(oldCard.id, { status: 'archived', supersededBy: successorId })
        // Other candidates for this rule must be compared with the newly active version.
        this.db.prepare(
          `UPDATE conflict_records SET old_card_id = ?, ai_advice = ?
           WHERE old_card_id = ? AND status = 'open' AND id <> ?`
        ).run(successorId, '生效版本已更新，请重新对比两个版本。', oldCard.id, id)
      }
      this.db.prepare(
        `UPDATE conflict_records SET status = ?, resolution_note = ?, resolved_at = ? WHERE id = ?`
      ).run(`resolved_${mode}`, resolutionNote || null, nowIso(), id)
    })
    tx()
    return this.getConflict(id)!
  }

  // ==================== Personal Profile ====================

  getPersonalProfile(): PersonalProfile {
    const personalCards = this.listCards({ tier: 'personal', status: 'active' })
    const totalDeliverables = (
      this.db.prepare('SELECT COUNT(*) AS cnt FROM deliverables').get() as { cnt: number }
    ).cnt
    const templateCount = (
      this.db.prepare('SELECT COUNT(*) AS cnt FROM templates').get() as { cnt: number }
    ).cnt

    const domainSet = new Set<string>()
    for (const c of personalCards) {
      domainSet.add(c.cardType)
    }

    const benchmarks = personalCards
      .filter((c) => c.cardType === '案例经验')
      .slice(0, 8)
      .map((c) => ({
        workType: c.title,
        effortRange: c.versionLabel || '个人沉淀',
        riskRange: c.originLabel
      }))

    return {
      personalCardCount: personalCards.length,
      deliverableTypeCount: templateCount,
      totalDeliverables,
      domains: Array.from(domainSet),
      benchmarks
    }
  }

  // ==================== Helpers ====================

  private upsertFts(cardId: string, title: string, content: string, originLabel: string): void {
    this.db.prepare('DELETE FROM knowledge_cards_fts WHERE card_id = ?').run(cardId)
    this.db
      .prepare(
        `INSERT INTO knowledge_cards_fts (card_id, title_tokens, content_tokens, origin_tokens)
         VALUES (?, ?, ?, ?)`
      )
      .run(
        cardId,
        tokenizeCjkForFts(title),
        tokenizeCjkForFts(content),
        tokenizeCjkForFts(originLabel)
      )
  }

  private mapSource(r: Record<string, unknown>): DataSource {
    return {
      id: String(r.id),
      name: String(r.name),
      rootPath: String(r.root_path),
      ...(r.mixed ? { mixed: true, archiveOwners: safeJsonParse<string[]>(String(r.owners), []) } : {}),
      tier: r.tier as KnowledgeTier,
      productId: r.product_id ? String(r.product_id) : null,
      projectId: r.project_id ? String(r.project_id) : null,
      recursive: Boolean(r.recursive),
      includeExts: safeJsonParse<string[]>(String(r.include_exts_json), []),
      excludeRules: String(r.exclude_rules),
      skipArchived: Boolean(r.skip_archived),
      watchMode: r.watch_mode as WatchMode,
      autoApproveThreshold:
        r.auto_approve_threshold !== null && r.auto_approve_threshold !== undefined
          ? Number(r.auto_approve_threshold)
          : null,
      status: String(r.status),
      stats: safeJsonParse<SourceStats>(String(r.stats_json), {
        docx: 0,
        xlsx: 0,
        pdf: 0,
        md: 0,
        txt: 0,
        code: 0
      }),
      lastSyncAt: r.last_sync_at ? String(r.last_sync_at) : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at)
    }
  }

  private mapCard(r: Record<string, unknown>): KnowledgeCard {
    return {
      id: String(r.id),
      tier: r.tier as KnowledgeTier,
      productId: r.product_id ? String(r.product_id) : null,
      projectId: r.project_id ? String(r.project_id) : null,
      rawFileId: r.raw_file_id ? String(r.raw_file_id) : null,
      cardType: r.card_type as KnowledgeCardType,
      status: r.status as KnowledgeCardStatus,
      title: String(r.title),
      content: String(r.content),
      originLabel: String(r.origin_label),
      originAnchor: String(r.origin_anchor),
      versionLabel: String(r.version_label),
      confidence: Number(r.confidence),
      applicableCondition: r.applicable_condition ? String(r.applicable_condition) : null,
      supersededBy: r.superseded_by ? String(r.superseded_by) : null,
      promotedFromCardId: r.promoted_from_card_id ? String(r.promoted_from_card_id) : null,
      usedCount: Number(r.used_count),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at)
    }
  }

  private mapConflict(r: Record<string, unknown>): ConflictRecord {
    const oldCardId = String(r.old_card_id)
    const newCardId = String(r.new_card_id)
    return {
      id: String(r.id),
      tier: r.tier as KnowledgeTier,
      projectId: r.project_id ? String(r.project_id) : null,
      productId: r.product_id ? String(r.product_id) : null,
      businessObject: String(r.business_object),
      oldCardId,
      newCardId,
      oldCard: this.getCard(oldCardId) || undefined,
      newCard: this.getCard(newCardId) || undefined,
      aiAdvice: String(r.ai_advice),
      status: r.status as ConflictStatus,
      resolutionNote: r.resolution_note ? String(r.resolution_note) : null,
      createdAt: String(r.created_at),
      resolvedAt: r.resolved_at ? String(r.resolved_at) : null
    }
  }
}
