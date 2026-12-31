import type Database from 'better-sqlite3'
import { DEFAULT_STAGES_BY_LINE } from '../../../shared/constants/playbooks'
import type { Product, Project, ProjectProfile, WorkLine } from '../../../shared/types/domain'
import { genId, nowIso, safeJsonParse } from '../utils'

export class ProjectRepository {
  constructor(private db: Database.Database) {}

  listProducts(): Product[] {
    const rows = this.db
      .prepare('SELECT * FROM products ORDER BY created_at ASC')
      .all() as Array<Record<string, unknown>>
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      currentVersion: String(r.current_version),
      description: String(r.description),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at)
    }))
  }

  createProduct(input: { name: string; currentVersion?: string; description?: string }): Product {
    const id = genId('prod')
    const ts = nowIso()
    this.db
      .prepare(
        `INSERT INTO products (id, name, current_version, description, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(id, input.name.trim(), input.currentVersion || 'V1.0', input.description || '', ts, ts)
    return this.listProducts().find((p) => p.id === id)!
  }

  listProjects(includeArchived = false): Project[] {
    const sql = includeArchived
      ? `SELECT p.*, pr.name AS product_name
         FROM projects p LEFT JOIN products pr ON p.product_id = pr.id
         ORDER BY p.created_at ASC`
      : `SELECT p.*, pr.name AS product_name
         FROM projects p LEFT JOIN products pr ON p.product_id = pr.id
         WHERE p.is_archived = 0
         ORDER BY p.created_at ASC`
    const rows = this.db.prepare(sql).all() as Array<Record<string, unknown>>
    return rows.map((r) => this.mapProject(r))
  }

  getProject(id: string): Project | null {
    const row = this.db
      .prepare(
        `SELECT p.*, pr.name AS product_name
         FROM projects p LEFT JOIN products pr ON p.product_id = pr.id
         WHERE p.id = ?`
      )
      .get(id) as Record<string, unknown> | undefined
    return row ? this.mapProject(row) : null
  }

  createProject(input: {
    id?: string
    name: string
    line: WorkLine
    productId?: string | null
    color?: string
    description?: string
    stageIdx?: number
    stages?: string[]
    profile?: Partial<ProjectProfile>
  }): Project {
    const trimmed = input.name.trim()
    const dup = this.db.prepare('SELECT id FROM projects WHERE name = ?').get(trimmed)
    if (dup) {
      throw new Error(`项目名称「${trimmed}」已存在，请使用其他名称`)
    }
    const id = input.id || genId('p')
    const ts = nowIso()
    const stages = input.stages ?? [...DEFAULT_STAGES_BY_LINE[input.line]]
    const profile: ProjectProfile = {
      client: input.profile?.client || trimmed.split(' · ')[0] || '待补充业务方',
      sponsor: input.profile?.sponsor || '待补充干系人',
      scope: input.profile?.scope || input.description || '待挂载目录后自动汇总范围',
      status: input.profile?.status || '项目已创建，等待导入资料与启动工作流',
      risks: input.profile?.risks || '暂无已识别风险',
      updatedAt: ts
    }

    this.db
      .prepare(
        `INSERT INTO projects
         (id, name, line, product_id, color, stage_idx, stages_json, description, profile_json, is_archived, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
      )
      .run(
        id,
        trimmed,
        input.line,
        input.productId ?? null,
        input.color || '#4361ee',
        input.stageIdx ?? 0,
        JSON.stringify(stages),
        input.description || '',
        JSON.stringify(profile),
        ts,
        ts
      )
    return this.getProject(id)!
  }

  updateProject(
    id: string,
    patch: Partial<{
      name: string
      line: WorkLine
      productId: string | null
      color: string
      stageIdx: number
      stages: string[]
      description: string
      profile: Partial<ProjectProfile>
      isArchived: boolean
    }>
  ): Project {
    const cur = this.getProject(id)
    if (!cur) throw new Error(`项目不存在: ${id}`)
    const ts = nowIso()
    const nextProfile: ProjectProfile = patch.profile
      ? { ...cur.profile, ...patch.profile, updatedAt: ts }
      : cur.profile
    this.db
      .prepare(
        `UPDATE projects
         SET name = ?, line = ?, product_id = ?, color = ?, stage_idx = ?,
             stages_json = ?, description = ?, profile_json = ?, is_archived = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        patch.name?.trim() || cur.name,
        patch.line || cur.line,
        patch.productId !== undefined ? patch.productId : cur.productId,
        patch.color || cur.color,
        patch.stageIdx !== undefined ? patch.stageIdx : cur.stageIdx,
        JSON.stringify(patch.stages || cur.stages),
        patch.description !== undefined ? patch.description : cur.description,
        JSON.stringify(nextProfile),
        patch.isArchived !== undefined ? (patch.isArchived ? 1 : 0) : cur.isArchived ? 1 : 0,
        ts,
        id
      )
    return this.getProject(id)!
  }

  handoffPresalesToDelivery(presalesProjectId: string): Project {
    const src = this.getProject(presalesProjectId)
    if (!src) throw new Error('源售前项目不存在')
    const linked = this.db.prepare('SELECT delivery_id FROM archive_handoffs WHERE presales_id=?').all(src.id) as {delivery_id:string}[]
    if (linked.length === 1) return this.getProject(linked[0].delivery_id)!
    if (linked.length > 1) throw new Error('已有多个关联交付项目，请在项目空间中选择')
    const baseClient = src.name.split(' · ')[0]
    const deliveryName = `${baseClient} · 交付实施阶段`
    const existing = this.db.prepare('SELECT id FROM projects WHERE name = ?').get(deliveryName) as
      | { id: string }
      | undefined
    if (existing) {
      return this.getProject(existing.id)!
    }
    return this.createProject({
      name: deliveryName,
      line: '交付实施',
      productId: src.productId,
      color: '#4361ee',
      description: `由售前项目《${src.name}》中标转入，承接需求拆解与工作量基线。`,
      profile: {
        client: src.profile.client,
        sponsor: src.profile.sponsor,
        scope: src.profile.scope,
        status: '中标转交付启动，已继承售前范围与估算基线',
        risks: src.profile.risks
      }
    })
  }

  getOtherProjectClients(excludeProjectId: string): string[] {
    const all = this.listProjects(true)
    const names = new Set<string>()
    for (const p of all) {
      if (p.id === excludeProjectId) continue
      const prefix = p.name.split(' · ')[0]?.trim()
      if (prefix && prefix.length >= 2 && !/产品|标准/.test(prefix)) names.add(prefix)
      const client = p.profile.client?.split('（')[0]?.trim()
      if (client && client.length >= 2 && !/标准产品|示例/.test(client)) names.add(client)
    }
    return Array.from(names)
  }

  private mapProject(r: Record<string, unknown>): Project {
    return {
      id: String(r.id),
      name: String(r.name),
      line: r.line as WorkLine,
      productId: r.product_id ? String(r.product_id) : null,
      productName: r.product_name ? String(r.product_name) : undefined,
      color: String(r.color),
      stageIdx: Number(r.stage_idx),
      stages: safeJsonParse<string[]>(String(r.stages_json), []),
      description: String(r.description),
      profile: safeJsonParse<ProjectProfile>(String(r.profile_json), {
        client: '',
        sponsor: '',
        scope: '',
        status: '',
        risks: ''
      }),
      isArchived: Boolean(r.is_archived),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at)
    }
  }
}
