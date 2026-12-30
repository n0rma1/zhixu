import type Database from 'better-sqlite3'
import type {
  AssistantCitation,
  AssistantMessage,
  AssistantSession,
  BackgroundJob,
  PlanPriority,
  PlanStatus,
  PlanTask,
  TodoItem,
  TodoSourceType
} from '../../../shared/types/domain'
import { genId, nowIso, safeJsonParse } from '../utils'

export class PlanTodoRepository {
  constructor(private db: Database.Database) {}

  // ==================== Plan Tasks ====================

  listTasks(filter?: {
    projectId?: string
    priority?: PlanPriority | 'all'
    status?: PlanStatus | 'all'
    search?: string
  }): PlanTask[] {
    const clauses: string[] = []
    const params: unknown[] = []
    if (filter?.projectId) {
      clauses.push('project_id = ?')
      params.push(filter.projectId)
    }
    if (filter?.priority && filter.priority !== 'all') {
      clauses.push('priority = ?')
      params.push(filter.priority)
    }
    if (filter?.status && filter.status !== 'all') {
      clauses.push('status = ?')
      params.push(filter.status)
    }
    if (filter?.search && filter.search.trim()) {
      const q = `%${filter.search.trim()}%`
      clauses.push('(name LIKE ? OR role LIKE ? OR note LIKE ?)')
      params.push(q, q, q)
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
    const rows = this.db
      .prepare(`SELECT * FROM plan_tasks ${where} ORDER BY sort_order ASC, start_date ASC`)
      .all(...params) as Array<Record<string, unknown>>
    return rows.map((r) => this.mapTask(r))
  }

  upsertTask(input: {
    id?: string
    projectId: string
    deliverableId?: string | null
    name: string
    priority: PlanPriority
    status: PlanStatus
    role: string
    startDate: string
    endDate: string
    pct: number
    isMilestone: boolean
    note: string
    sortOrder?: number
  }): PlanTask {
    const ts = nowIso()
    const id = input.id || genId('pt')
    const existing = this.db.prepare('SELECT id FROM plan_tasks WHERE id = ?').get(id)

    if (existing) {
      this.db
        .prepare(
          `UPDATE plan_tasks
           SET project_id = ?, deliverable_id = ?, name = ?, priority = ?, status = ?,
               role = ?, start_date = ?, end_date = ?, pct = ?, is_milestone = ?,
               note = ?, sort_order = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(
          input.projectId,
          input.deliverableId ?? null,
          input.name,
          input.priority,
          input.status,
          input.role,
          input.startDate,
          input.endDate,
          Math.max(0, Math.min(100, Math.round(input.pct))),
          input.isMilestone ? 1 : 0,
          input.note,
          input.sortOrder ?? 0,
          ts,
          id
        )
    } else {
      const maxOrder = (
        this.db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM plan_tasks').get() as {
          m: number
        }
      ).m
      this.db
        .prepare(
          `INSERT INTO plan_tasks
           (id, project_id, deliverable_id, name, priority, status, role, start_date, end_date,
            pct, is_milestone, note, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          input.projectId,
          input.deliverableId ?? null,
          input.name,
          input.priority,
          input.status,
          input.role,
          input.startDate,
          input.endDate,
          Math.max(0, Math.min(100, Math.round(input.pct))),
          input.isMilestone ? 1 : 0,
          input.note,
          input.sortOrder ?? maxOrder + 1,
          ts,
          ts
        )
    }
    const row = this.db.prepare('SELECT * FROM plan_tasks WHERE id = ?').get(id) as Record<
      string,
      unknown
    >
    return this.mapTask(row)
  }

  deleteTask(id: string): void {
    this.db.prepare('DELETE FROM plan_tasks WHERE id = ?').run(id)
  }

  // ==================== Todos ====================

  listTodos(filter?: { projectId?: string; done?: boolean }): TodoItem[] {
    const clauses: string[] = []
    const params: unknown[] = []
    if (filter?.projectId) {
      clauses.push('project_id = ?')
      params.push(filter.projectId)
    }
    if (filter?.done !== undefined) {
      clauses.push('done = ?')
      params.push(filter.done ? 1 : 0)
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
    const rows = this.db
      .prepare(`SELECT * FROM todo_items ${where} ORDER BY done ASC, due_date ASC, created_at DESC`)
      .all(...params) as Array<Record<string, unknown>>
    return rows.map((r) => this.mapTodo(r))
  }

  createTodo(input: {
    id?: string
    projectId?: string | null
    title: string
    dueDate?: string | null
    sourceType: TodoSourceType
    refType?: 'deliverable' | 'conflict' | 'plan_task' | null
    refId?: string | null
    done?: boolean
  }): TodoItem {
    const id = input.id || genId('t')
    const ts = nowIso()
    this.db
      .prepare(
        `INSERT INTO todo_items
         (id, project_id, title, due_date, source_type, ref_type, ref_id, done, done_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.projectId ?? null,
        input.title,
        input.dueDate ?? null,
        input.sourceType,
        input.refType ?? null,
        input.refId ?? null,
        input.done ? 1 : 0,
        input.done ? ts : null,
        ts,
        ts
      )
    const row = this.db.prepare('SELECT * FROM todo_items WHERE id = ?').get(id) as Record<
      string,
      unknown
    >
    return this.mapTodo(row)
  }

  toggleTodo(id: string): TodoItem {
    const row = this.db.prepare('SELECT * FROM todo_items WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined
    if (!row) throw new Error(`待办不存在: ${id}`)
    const nextDone = row.done ? 0 : 1
    const ts = nowIso()
    this.db
      .prepare('UPDATE todo_items SET done = ?, done_at = ?, updated_at = ? WHERE id = ?')
      .run(nextDone, nextDone ? ts : null, ts, id)
    const updated = this.db.prepare('SELECT * FROM todo_items WHERE id = ?').get(id) as Record<
      string,
      unknown
    >
    return this.mapTodo(updated)
  }

  deleteTodo(id: string): void {
    this.db.prepare('DELETE FROM todo_items WHERE id = ?').run(id)
  }

  // ==================== Assistant Sessions & Messages ====================

  ensureDefaultSession(): AssistantSession {
    const existing = this.db
      .prepare('SELECT * FROM assistant_sessions ORDER BY updated_at DESC LIMIT 1')
      .get() as Record<string, unknown> | undefined
    if (existing) return this.mapSession(existing)
    const ts = nowIso()
    const id = 'sess_default'
    // If legacy messages exist, derive title from first user message
    const firstUser = this.db
      .prepare(`SELECT content FROM assistant_messages WHERE role = 'user' ORDER BY created_at ASC LIMIT 1`)
      .get() as { content: string } | undefined
    const title = firstUser?.content
      ? firstUser.content.trim().slice(0, 20)
      : '工作台 AI 助手'
    this.db
      .prepare(
        `INSERT OR IGNORE INTO assistant_sessions
         (id, title, mode, scope, context_page, context_kb_tab, context_project_id, context_deliverable_id, context_focus_doc_json, created_at, updated_at)
         VALUES (?, ?, 'qa', 'all', NULL, NULL, NULL, NULL, NULL, ?, ?)`
      )
      .run(id, title, ts, ts)
    this.db
      .prepare(`UPDATE assistant_messages SET session_id = ? WHERE session_id IS NULL OR session_id = ''`)
      .run(id)
    const row = this.db.prepare('SELECT * FROM assistant_sessions WHERE id = ?').get(id) as Record<
      string,
      unknown
    >
    return this.mapSession(row)
  }

  listAssistantSessions(): AssistantSession[] {
    this.ensureDefaultSession()
    const rows = this.db
      .prepare(
        `SELECT s.*,
                (SELECT COUNT(*) FROM assistant_messages m WHERE m.session_id = s.id) AS msg_count
         FROM assistant_sessions s
         ORDER BY s.updated_at DESC`
      )
      .all() as Array<Record<string, unknown>>
    return rows.map((r) => this.mapSession(r))
  }

  getAssistantSession(id: string): AssistantSession | null {
    const row = this.db
      .prepare(
        `SELECT s.*,
                (SELECT COUNT(*) FROM assistant_messages m WHERE m.session_id = s.id) AS msg_count
         FROM assistant_sessions s
         WHERE s.id = ?`
      )
      .get(id) as Record<string, unknown> | undefined
    return row ? this.mapSession(row) : null
  }

  createAssistantSession(input?: {
    title?: string
    mode?: 'qa' | 'debug'
    scope?: 'project' | 'product' | 'personal' | 'all'
    contextPage?: string | null
    contextKbTab?: string | null
    contextProjectId?: string | null
    contextDeliverableId?: string | null
    contextFocusDoc?: { rawFileId: string; title: string; category: string } | null
  }): AssistantSession {
    const id = genId('sess')
    const ts = nowIso()
    const countRow = this.db.prepare('SELECT COUNT(*) AS cnt FROM assistant_sessions').get() as {
      cnt: number
    }
    const title = (input?.title || '').trim() || `新对话 #${(countRow?.cnt || 0) + 1}`
    this.db
      .prepare(
        `INSERT INTO assistant_sessions
         (id, title, mode, scope, context_page, context_kb_tab, context_project_id, context_deliverable_id, context_focus_doc_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        title,
        input?.mode || 'qa',
        input?.scope || 'all',
        input?.contextPage ?? null,
        input?.contextKbTab ?? null,
        input?.contextProjectId ?? null,
        input?.contextDeliverableId ?? null,
        input?.contextFocusDoc ? JSON.stringify(input.contextFocusDoc) : null,
        ts,
        ts
      )
    return this.getAssistantSession(id)!
  }

  updateAssistantSession(
    id: string,
    patch: Partial<{
      title: string
      mode: 'qa' | 'debug'
      scope: 'project' | 'product' | 'personal' | 'all'
      contextPage: string | null
      contextKbTab: string | null
      contextProjectId: string | null
      contextDeliverableId: string | null
      contextFocusDoc: { rawFileId: string; title: string; category: string } | null
    }>
  ): AssistantSession | null {
    const cur = this.getAssistantSession(id)
    if (!cur) return null
    const ts = nowIso()
    this.db
      .prepare(
        `UPDATE assistant_sessions
         SET title = ?, mode = ?, scope = ?, context_page = ?, context_kb_tab = ?,
             context_project_id = ?, context_deliverable_id = ?, context_focus_doc_json = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        patch.title !== undefined ? patch.title : cur.title,
        patch.mode !== undefined ? patch.mode : cur.mode,
        patch.scope !== undefined ? patch.scope : cur.scope,
        patch.contextPage !== undefined ? patch.contextPage : cur.contextPage,
        patch.contextKbTab !== undefined ? patch.contextKbTab : cur.contextKbTab,
        patch.contextProjectId !== undefined ? patch.contextProjectId : cur.contextProjectId,
        patch.contextDeliverableId !== undefined ? patch.contextDeliverableId : cur.contextDeliverableId,
        patch.contextFocusDoc !== undefined
          ? patch.contextFocusDoc
            ? JSON.stringify(patch.contextFocusDoc)
            : null
          : cur.contextFocusDoc
            ? JSON.stringify(cur.contextFocusDoc)
            : null,
        ts,
        id
      )
    return this.getAssistantSession(id)
  }

  deleteAssistantSession(id: string): void {
    const tx = this.db.transaction(() => {
      this.db.prepare('DELETE FROM assistant_messages WHERE session_id = ?').run(id)
      this.db.prepare('DELETE FROM assistant_sessions WHERE id = ?').run(id)
    })
    tx()
    this.ensureDefaultSession()
  }

  listAssistantMessages(limit = 200, sessionId?: string): AssistantMessage[] {
    this.ensureDefaultSession()
    const rows = sessionId
      ? (this.db
          .prepare('SELECT * FROM assistant_messages WHERE session_id = ? ORDER BY created_at ASC LIMIT ?')
          .all(sessionId, limit) as Array<Record<string, unknown>>)
      : (this.db
          .prepare('SELECT * FROM assistant_messages ORDER BY created_at ASC LIMIT ?')
          .all(limit) as Array<Record<string, unknown>>)
    return rows.map((r) => ({
      id: String(r.id),
      sessionId: r.session_id ? String(r.session_id) : 'sess_default',
      mode: r.mode as 'qa' | 'debug',
      scope: r.scope as 'project' | 'product' | 'personal' | 'all',
      projectId: r.project_id ? String(r.project_id) : null,
      role: r.role as 'user' | 'assistant',
      content: String(r.content),
      citations: safeJsonParse<AssistantCitation[]>(String(r.citations_json), []),
      createdAt: String(r.created_at)
    }))
  }

  addAssistantMessage(input: {
    sessionId?: string
    mode: 'qa' | 'debug'
    scope: 'project' | 'product' | 'personal' | 'all'
    projectId?: string | null
    role: 'user' | 'assistant'
    content: string
    citations?: AssistantCitation[]
  }): AssistantMessage {
    const defSess = this.ensureDefaultSession()
    const sessionId = input.sessionId && this.getAssistantSession(input.sessionId) ? input.sessionId : defSess.id
    const id = genId('msg')
    const ts = nowIso()
    this.db
      .prepare(
        `INSERT INTO assistant_messages (id, session_id, mode, scope, project_id, role, content, citations_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        sessionId,
        input.mode,
        input.scope,
        input.projectId ?? null,
        input.role,
        input.content,
        JSON.stringify(input.citations ?? []),
        ts
      )
    this.db.prepare('UPDATE assistant_sessions SET updated_at = ? WHERE id = ?').run(ts, sessionId)
    return {
      id,
      sessionId,
      mode: input.mode,
      scope: input.scope,
      projectId: input.projectId ?? null,
      role: input.role,
      content: input.content,
      citations: input.citations ?? [],
      createdAt: ts
    }
  }

  clearAssistantMessages(sessionId?: string): void {
    if (sessionId) {
      this.db.prepare('DELETE FROM assistant_messages WHERE session_id = ?').run(sessionId)
    } else {
      this.db.prepare('DELETE FROM assistant_messages').run()
    }
  }

  private mapSession(r: Record<string, unknown>): AssistantSession {
    return {
      id: String(r.id),
      title: String(r.title),
      mode: (r.mode as 'qa' | 'debug') || 'qa',
      scope: (r.scope as 'project' | 'product' | 'personal' | 'all') || 'all',
      contextPage: r.context_page ? String(r.context_page) : null,
      contextKbTab: r.context_kb_tab ? String(r.context_kb_tab) : null,
      contextProjectId: r.context_project_id ? String(r.context_project_id) : null,
      contextDeliverableId: r.context_deliverable_id ? String(r.context_deliverable_id) : null,
      contextFocusDoc: r.context_focus_doc_json
        ? safeJsonParse<{ rawFileId: string; title: string; category: string } | null>(
            String(r.context_focus_doc_json),
            null
          )
        : null,
      messageCount: Number(r.msg_count ?? 0),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at)
    }
  }

  // ==================== Background Jobs ====================

  createJob(jobType: BackgroundJob['jobType'], payload: Record<string, unknown> = {}): BackgroundJob {
    const id = genId('job')
    const ts = nowIso()
    this.db
      .prepare(
        `INSERT INTO background_jobs
         (id, job_type, status, progress_current, progress_total, payload_json, error_msg, created_at, updated_at)
         VALUES (?, ?, 'running', 0, 0, ?, NULL, ?, ?)`
      )
      .run(id, jobType, JSON.stringify(payload), ts, ts)
    return {
      id,
      jobType,
      status: 'running',
      progressCurrent: 0,
      progressTotal: 0,
      payload,
      errorMsg: null,
      createdAt: ts,
      updatedAt: ts
    }
  }

  updateJob(
    id: string,
    patch: Partial<{
      status: BackgroundJob['status']
      progressCurrent: number
      progressTotal: number
      errorMsg: string | null
    }>
  ): void {
    const cur = this.db.prepare('SELECT * FROM background_jobs WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined
    if (!cur) return
    this.db
      .prepare(
        `UPDATE background_jobs
         SET status = ?, progress_current = ?, progress_total = ?, error_msg = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        patch.status ?? cur.status,
        patch.progressCurrent ?? cur.progress_current,
        patch.progressTotal ?? cur.progress_total,
        patch.errorMsg !== undefined ? patch.errorMsg : cur.error_msg,
        nowIso(),
        id
      )
  }

  private mapTask(r: Record<string, unknown>): PlanTask {
    return {
      id: String(r.id),
      projectId: String(r.project_id),
      deliverableId: r.deliverable_id ? String(r.deliverable_id) : null,
      name: String(r.name),
      priority: r.priority as PlanPriority,
      status: r.status as PlanStatus,
      role: String(r.role),
      startDate: String(r.start_date),
      endDate: String(r.end_date),
      pct: Number(r.pct),
      isMilestone: Boolean(r.is_milestone),
      note: String(r.note),
      sortOrder: Number(r.sort_order),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at)
    }
  }

  private mapTodo(r: Record<string, unknown>): TodoItem {
    return {
      id: String(r.id),
      projectId: r.project_id ? String(r.project_id) : null,
      title: String(r.title),
      dueDate: r.due_date ? String(r.due_date) : null,
      sourceType: r.source_type as TodoSourceType,
      refType: (r.ref_type as TodoItem['refType']) ?? null,
      refId: r.ref_id ? String(r.ref_id) : null,
      done: Boolean(r.done),
      doneAt: r.done_at ? String(r.done_at) : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at)
    }
  }
}
