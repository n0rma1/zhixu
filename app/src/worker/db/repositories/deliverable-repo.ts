import type Database from 'better-sqlite3'
import type {
  CitationSnapshot,
  Deliverable,
  DeliverableContent,
  DeliverableMode,
  DeliverableStatus,
  DeliverableVersion,
  OpenItem,
  QaResult
} from '../../../shared/types/domain'
import { genId, nowIso, safeJsonParse } from '../utils'

export class DeliverableRepository {
  constructor(private db: Database.Database) {}

  listDeliverables(filter?: { projectId?: string; search?: string }): Deliverable[] {
    const clauses: string[] = []
    const params: unknown[] = []
    if (filter?.projectId) {
      clauses.push('project_id = ?')
      params.push(filter.projectId)
    }
    if (filter?.search && filter.search.trim()) {
      const q = `%${filter.search.trim()}%`
      clauses.push('(title LIKE ? OR status LIKE ?)')
      params.push(q, q)
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
    const rows = this.db
      .prepare(`SELECT * FROM deliverables ${where} ORDER BY updated_at DESC`)
      .all(...params) as Array<Record<string, unknown>>
    return rows.map((r) => this.mapDeliverable(r))
  }

  getDeliverable(id: string): Deliverable | null {
    const row = this.db.prepare('SELECT * FROM deliverables WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined
    return row ? this.mapDeliverable(row) : null
  }

  createDeliverable(input: {
    id?: string
    projectId: string
    templateId: string
    templateVersionId: string
    title: string
    mode: DeliverableMode
    status?: DeliverableStatus
    modelUsed: string
    inputs: Record<string, string>
    content: DeliverableContent
    openItems?: OpenItem[]
    qaResult?: QaResult
    citations: CitationSnapshot[]
    upstreamIds?: string[]
    relationType?: 'derived_from' | 'converted_to_ppt'
    diffSummary?: string
  }): Deliverable {
    const id = input.id || genId('d')
    const ts = nowIso()

    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO deliverables
           (id, project_id, template_id, template_version_id, title, mode, status, current_version_num,
            model_used, inputs_json, content_json, open_items_json, qa_result_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          input.projectId,
          input.templateId,
          input.templateVersionId,
          input.title,
          input.mode,
          input.status ?? 'draft',
          input.modelUsed,
          JSON.stringify(input.inputs),
          JSON.stringify(input.content),
          JSON.stringify(input.openItems ?? []),
          JSON.stringify(input.qaResult ?? { score: 90, items: [] }),
          ts,
          ts
        )

      // Immutable initial version snapshot with full citation text locked (Redline R4)
      this.db
        .prepare(
          `INSERT INTO deliverable_versions
           (id, deliverable_id, version_num, content_json, citation_snapshot_json, diff_summary, created_at)
           VALUES (?, ?, 1, ?, ?, ?, ?)`
        )
        .run(
          genId('dv'),
          id,
          JSON.stringify(input.content),
          JSON.stringify(input.citations),
          input.diffSummary || '初始创建版本，已锁定模板版本与引用卡片全文快照',
          ts
        )

      if (input.upstreamIds && input.upstreamIds.length > 0) {
        const relStmt = this.db.prepare(
          `INSERT OR IGNORE INTO deliverable_relations (id, upstream_id, downstream_id, relation_type, created_at)
           VALUES (?, ?, ?, ?, ?)`
        )
        for (const upId of input.upstreamIds) {
          relStmt.run(genId('rel'), upId, id, input.relationType ?? 'derived_from', ts)
        }
      }
    })
    tx()
    return this.getDeliverable(id)!
  }

  saveContent(
    id: string,
    patch: {
      content: DeliverableContent
      openItems?: OpenItem[]
      qaResult?: QaResult
      diffSummary?: string
      bumpVersion?: boolean
    }
  ): Deliverable {
    const cur = this.getDeliverable(id)
    if (!cur) throw new Error(`交付物不存在: ${id}`)
    const ts = nowIso()
    const bump = patch.bumpVersion !== false
    const nextVer = bump ? cur.currentVersionNum + 1 : cur.currentVersionNum

    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE deliverables
           SET content_json = ?, open_items_json = ?, qa_result_json = ?,
               current_version_num = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(
          JSON.stringify(patch.content),
          JSON.stringify(patch.openItems ?? cur.openItems),
          JSON.stringify(patch.qaResult ?? cur.qaResult),
          nextVer,
          ts,
          id
        )

      if (bump) {
        this.db
          .prepare(
            `INSERT INTO deliverable_versions
             (id, deliverable_id, version_num, content_json, citation_snapshot_json, diff_summary, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            genId('dv'),
            id,
            nextVer,
            JSON.stringify(patch.content),
            JSON.stringify(cur.citations),
            patch.diffSummary || `编辑保存升级至 V${nextVer}`,
            ts
          )
      }
    })
    tx()
    return this.getDeliverable(id)!
  }

  updateStatus(id: string, status: DeliverableStatus): Deliverable {
    this.db
      .prepare('UPDATE deliverables SET status = ?, updated_at = ? WHERE id = ?')
      .run(status, nowIso(), id)
    return this.getDeliverable(id)!
  }

  getVersions(deliverableId: string): DeliverableVersion[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM deliverable_versions
         WHERE deliverable_id = ?
         ORDER BY version_num DESC`
      )
      .all(deliverableId) as Array<Record<string, unknown>>
    return rows.map((r) => ({
      id: String(r.id),
      deliverableId: String(r.deliverable_id),
      versionNum: Number(r.version_num),
      content: safeJsonParse<DeliverableContent>(String(r.content_json), {}),
      citationSnapshot: safeJsonParse<CitationSnapshot[]>(String(r.citation_snapshot_json), []),
      diffSummary: String(r.diff_summary),
      createdAt: String(r.created_at)
    }))
  }

  rollbackVersion(deliverableId: string, targetVersionNum: number): Deliverable {
    const versions = this.getVersions(deliverableId)
    const target = versions.find((v) => v.versionNum === targetVersionNum)
    if (!target) throw new Error(`未找到版本 V${targetVersionNum}`)
    return this.saveContent(deliverableId, {
      content: target.content,
      diffSummary: `从 V${targetVersionNum} 回滚恢复`,
      bumpVersion: true
    })
  }

  private mapDeliverable(r: Record<string, unknown>): Deliverable {
    const id = String(r.id)
    const latestVer = this.db
      .prepare(
        `SELECT citation_snapshot_json FROM deliverable_versions
         WHERE deliverable_id = ?
         ORDER BY version_num DESC LIMIT 1`
      )
      .get(id) as { citation_snapshot_json: string } | undefined

    const rels = this.db
      .prepare('SELECT upstream_id FROM deliverable_relations WHERE downstream_id = ?')
      .all(id) as Array<{ upstream_id: string }>

    return {
      id,
      projectId: String(r.project_id),
      templateId: String(r.template_id),
      templateVersionId: String(r.template_version_id),
      title: String(r.title),
      mode: r.mode as DeliverableMode,
      status: r.status as DeliverableStatus,
      currentVersionNum: Number(r.current_version_num),
      modelUsed: String(r.model_used),
      inputs: safeJsonParse<Record<string, string>>(String(r.inputs_json), {}),
      content: safeJsonParse<DeliverableContent>(String(r.content_json), {}),
      openItems: safeJsonParse<OpenItem[]>(String(r.open_items_json), []),
      qaResult: safeJsonParse<QaResult>(String(r.qa_result_json), { score: 90, items: [] }),
      citations: safeJsonParse<CitationSnapshot[]>(latestVer?.citation_snapshot_json, []),
      upstreamIds: rels.map((x) => x.upstream_id),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at)
    }
  }
}
