import { ArchiveService } from './ingestion/archive'
import { SourceJobs } from './ingestion/source-jobs'
import { baseUrl, canReuseKey, cloudConfigIssue, isCloudProtocol } from '../shared/cloud-model'
import fs from 'fs'
import path from 'path'
import { isWorkspaceCard } from '../shared/project-knowledge'
import { IPC_CHANNELS, IPC_EVENTS } from '../shared/ipc/channels'
import { DOC_CATEGORIES } from '../shared/doc-categories'
import {
  ConflictResolutionSchema,
  GenerationStartSchema,
  PlanTaskUpsertSchema,
  ProjectCreateSchema,
  ProviderUpsertSchema,
  SourceCreateSchema,
  TemplateSaveSchema,
  TodoCreateSchema
} from '../shared/schemas'
import type {
  BootstrapPayload,
  DataSource,
  DeliverableContent,
  DeliverableStatus,
  ExportFormat,
  FileDocRole,
  GlobalSearchResult,
  KnowledgeCardType,
  KnowledgeTier,
  PlanPriority,
  PlanStatus,
  PptThemeId,
  TaskRouteType
} from '../shared/types/domain'
import { openDatabase, type ZhixuDbContext } from './db/connection'
import {
  clearBusinessData,
  createRepositories,
  ensureBaseDefaults,
  type Repositories
} from './db/seed'
import {
  createWorkspaceBackupZip,
  exportDeliverableToFile,
  exportPlanTasksToFile
} from './exporters'
import { buildDynamicCanvas } from './generation/canvas-builder'
import { detectComposerIntent } from './generation/intent'
import { generateContextualSuggestions } from './generation/suggestions'
import {
  convertDeliverableToPpt,
  generateClarifyQuestions,
  generateDeliverablePipeline,
  generateWeeklyReportMarkdown,
  rewriteDeliverableSection,
  runAssistantQuery
} from './generation/pipeline'
import { extractFullTextFromContent, extractReqIds, runDeterministicQaCheck } from './generation/qa-checker'
import { parseSampleToTemplateDraft } from './generation/template-parser'
import { KnowledgeLibraryService } from './ingestion/library'
import { previewConflictMerge } from './ingestion/conflict-merge'
import { parseLocalFile } from './ingestion/parsers'
import { buildDocumentRichPreview } from './ingestion/parsers/preview'
import { confirmPersonalKnowledge, extractPersonalKnowledge } from './ingestion/personal-knowledge'
import { buildPromotePreview, confirmPromoteCard } from './ingestion/promote'
import { classifyDocBatch, CLASSIFY_BATCH_SIZE } from './ingestion/doc-classify'
import { previewPlanExtraction } from './ingestion/plan-extract'
import { curateSelectedFiles, previewDirectoryScan, syncDataSource, type SyncReport } from './ingestion/scanner'
import { AutoScanScheduler } from './ingestion/auto-scan'
import { SourceWatcherManager } from './ingestion/watcher'
import { discoverClaudeBinary } from './models/cli-discovery'
import { ModelGateway, type SecretResolver } from './models/gateway'

export type EventEmitterFn = (event: string, payload: unknown) => void
export type SecretEncryptorFn = (plain: string) => Promise<string>

export class ZhixuCoreService {
  readonly dbCtx: ZhixuDbContext
  readonly repos: Repositories
  readonly library: KnowledgeLibraryService
  readonly archive: ArchiveService
  readonly gateway: ModelGateway
  readonly watcher: SourceWatcherManager
  readonly autoScan: AutoScanScheduler
  private readonly sourceJobs: SourceJobs
  private readonly changedDuringJob = new Set<string>()
  private readonly activeAborts = new Map<string, AbortController>()

  constructor(
    private readonly dataDir: string,
    private readonly emitEvent: EventEmitterFn,
    private readonly encryptSecret: SecretEncryptorFn,
    decryptSecret: SecretResolver,
    private readonly appVersion = '0.2.0',
    inMemory = false
  ) {
    this.dbCtx = openDatabase(dataDir, inMemory)
    this.repos = createRepositories(this.dbCtx.db, dataDir)
    ensureBaseDefaults(this.repos, dataDir)
    this.gateway = new ModelGateway(this.repos, decryptSecret)
    this.library = new KnowledgeLibraryService(this.dbCtx.db, this.repos, this.gateway)
    this.sourceJobs = new SourceJobs(progress => {
      this.emitEvent(IPC_EVENTS.JOB_PROGRESS, progress)
      const { sourceId, jobType, status } = progress
      if (!sourceId) return
      if (jobType === 'archive_scan' && status === 'running') {
        this.emitEvent(IPC_EVENTS.ARCHIVE_PROGRESS, progress)
      }
      if (status === 'cancelled') this.discardWatchChanges(sourceId)
      if (status === 'done' && this.changedDuringJob.delete(sourceId)) this.scanChangedSource(sourceId)
    })
    this.archive = new ArchiveService(this.dbCtx.db, this.repos, this.gateway, this.sourceJobs,
      () => this.emitEvent(IPC_EVENTS.KB_QUEUE_UPDATED,{archive:true}))
    this.watcher = new SourceWatcherManager((sourceId, paths) => {
      this.emitEvent(IPC_EVENTS.SOURCE_FILE_CHANGED, { sourceId, paths })
      this.scanChangedSource(sourceId)
    })
    // Timed zero-token fallback sweep: the realtime watcher only covers
    // realtime mounts and can miss events, so every mounted, non-paused
    // source is re-checked on a fixed interval (re-entry safe, cleared on dispose).
    this.autoScan = new AutoScanScheduler({
      listSources: () => this.repos.kb.listSources(),
      shouldSkip: (s) => !!this.sourceJobs.forSource(s.id) || (s.mixed === true && this.archive.paused(s.id)),
      scan: (s) => this.scanChangedSource(s.id)
    })
  }

  private discardWatchChanges(id: string) {
    this.changedDuringJob.delete(id)
    this.watcher.clearPending(id)
  }

  private scanChangedSource(id: string) {
    // Coalesce notifications during a scan. A cancelled run must not restart itself.
    if (this.sourceJobs.forSource(id)) {
      this.changedDuringJob.add(id)
      return
    }
    const src = this.repos.kb.getSource(id)
    if (!src) return
    if (src.mixed) {
      if (this.archive.paused(id)) {
        this.changedDuringJob.add(id)
        return
      }
      // Background auto-triggered scans stay strictly zero-token:
      // rule-based screening only, never a silent model call.
      void this.archive.run(src, { action: 'scan', localOnly: true }).catch(() => {})
      return
    }
    void this.scanSource(src, { useLlm: false }).then(({ report }) => {
      this.notifyScanChanges(report)
    }).catch(() => {})
  }

  /** Notifies the renderer on the existing event channels once a background scan changed something. */
  private notifyScanChanges(report: SyncReport) {
    if (report.parsedFiles > 0 || report.removedFiles > 0 || report.createdCards > 0 ||
        report.detectedConflicts > 0) {
      this.emitEvent(IPC_EVENTS.KB_QUEUE_UPDATED, report)
    }
    if (report.detectedConflicts > 0) this.emitEvent(IPC_EVENTS.KB_CONFLICT_DETECTED, report)
  }

  private async scanSource(src: DataSource, input: Record<string, unknown>, requestId?: string) {
    const report = await this.sourceJobs.run('folder_scan', { ...src, requestId }, job =>
      syncDataSource(this.repos, this.gateway, src, {
        ...job,
        // Catalog scans are strictly zero-token unless a caller explicitly
        // opts in; AI classification is a separate, user-initiated action
        // (reclassification entry / curation with extraction).
        useLlm: input.useLlm === true,
        pptOnly: input.pptOnly === true,
        pptOcr: input.pptOcr === true,
        extractMode: input.extractMode === 'key_only' || input.extractMode === 'all' ? input.extractMode : 'catalog_only'
      }),
    // 本地 0-Token 编目一律静默（挂载首扫 / 手动刷新 / 监听与定时兜底）：
    // 不进右下角任务队列，仅由目录卡片的同步状态行呈现。
    undefined, { silent: input.useLlm !== true })
    return { source: this.repos.kb.getSource(src.id)!, report }
  }

  startBackgroundSync(): void {
    for (const s of this.repos.kb.listSources()) {
      this.watcher.watchSource(s)
    }
    this.autoScan.start()
  }

  dispose(): void {
    this.autoScan.stop()
    this.watcher.closeAll()
    for (const job of this.sourceJobs.list()) this.sourceJobs.cancel(job.jobId)
    for (const c of this.activeAborts.values()) c.abort()
    this.activeAborts.clear()
    this.dbCtx.close()
  }

  private listModelProviders() {
    return this.repos.settings.listProviders().map(p => p.type === 'ccr'
      ? { ...p, detectedBinPath: discoverClaudeBinary(p.config.binPath) || undefined }
      : p)
  }

  getBootstrap(): BootstrapPayload {
    const cards = this.repos.kb.listCards({ status: 'active' })
    return {
      library: this.library.load(cards),
      platform: process.platform as 'darwin' | 'win32' | 'linux',
      appVersion: this.appVersion,
      settings: this.repos.settings.getSettings(),
      products: this.repos.projects.listProducts(),
      projects: this.repos.projects.listProjects(),
      sources: this.repos.kb.listSources(),
      cards,
      queue: this.repos.kb.listQueue(),
      conflicts: this.repos.kb.listConflicts('open'),
      templates: this.repos.templates.listTemplates(),
      deliverables: this.repos.deliverables.listDeliverables(),
      planTasks: this.repos.plan.listTasks(),
      todos: this.repos.plan.listTodos(),
      providers: this.listModelProviders(),
      taskRoutes: this.repos.settings.getTaskRoutes(),
      assistantSessions: this.repos.plan.listAssistantSessions(),
      assistantMessages: this.repos.plan.listAssistantMessages(),
      personalProfile: this.repos.kb.getPersonalProfile()
    }
  }

  async handleRpc(channel: string, payload: unknown): Promise<unknown> {
    const p = (payload ?? {}) as Record<string, unknown>

    const requestId = typeof p.requestId === 'string' && p.requestId.length <= 128 ? p.requestId : undefined
    switch (channel) {
      case IPC_CHANNELS.APP_GET_BOOTSTRAP:
        return this.getBootstrap()

      case IPC_CHANNELS.APP_RESET_DEMO_DATA:
      case IPC_CHANNELS.APP_CLEAR_DEMO_DATA:
        if (this.sourceJobs.list().length) throw new Error('仍有目录任务在执行，请先取消或等待结束')
        clearBusinessData(this.dbCtx.db)
        ensureBaseDefaults(this.repos, this.dataDir)
        return this.getBootstrap()

      case IPC_CHANNELS.APP_BACKUP_WORKSPACE: {
        const dateTag = new Date().toISOString().slice(0, 10).replace(/-/g, '')
        const target =
          typeof p.targetPath === 'string' && p.targetPath
            ? p.targetPath
            : path.join(this.dataDir, 'exports', `ZhixuWorkspace_Backup_${dateTag}.zip`)
        const saved = await createWorkspaceBackupZip(this.dataDir, target)
        return { filePath: saved }
      }

      case IPC_CHANNELS.APP_GLOBAL_SEARCH: {
        const q = String(p.query || '').trim().toLowerCase()
        if (!q) {
          const empty: GlobalSearchResult = { projects: [], deliverables: [], cards: [], templates: [] }
          return empty
        }
        const projects = this.repos.projects
          .listProjects()
          .filter((x) => (x.name + x.description + x.line).toLowerCase().includes(q))
          .slice(0, 6)
        const deliverables = this.repos.deliverables.listDeliverables({ search: q }).slice(0, 8)
        const cards = this.repos.kb
          .searchCardsScoped({ query: q, scope: 'all', limit: 8 })
          .map((h) => h.card)
        const templates = this.repos.templates
          .listTemplates()
          .filter((t) => (t.name + t.description + t.groupLine).toLowerCase().includes(q))
          .slice(0, 6)
        return { projects, deliverables, cards, templates } satisfies GlobalSearchResult
      }

      // ==================== Projects & Products ====================
      case IPC_CHANNELS.PRODUCT_LIST:
        return this.repos.projects.listProducts()
      case IPC_CHANNELS.PRODUCT_CREATE:
        return this.repos.projects.createProduct({
          name: String(p.name || ''),
          currentVersion: p.currentVersion ? String(p.currentVersion) : 'V1.0',
          description: p.description ? String(p.description) : ''
        })
      case IPC_CHANNELS.PROJECT_LIST:
        return this.repos.projects.listProjects(Boolean(p.includeArchived))
      case IPC_CHANNELS.PROJECT_GET:
        return this.repos.projects.getProject(String(p.id))
      case IPC_CHANNELS.PROJECT_CREATE: {
        const parsed = ProjectCreateSchema.parse(p)
        return this.repos.projects.createProject(parsed)
      }
      case IPC_CHANNELS.PROJECT_UPDATE:
        return this.repos.projects.updateProject(String(p.id), p.patch as Record<string, unknown>)
      case IPC_CHANNELS.PROJECT_HANDOFF_TO_DELIVERY:
        return this.repos.projects.handoffPresalesToDelivery(String(p.projectId))

      // ==================== Data Sources ====================
      case IPC_CHANNELS.SOURCE_ACTIVE_JOBS:
        return this.sourceJobs.list()
      case IPC_CHANNELS.SOURCE_CANCEL_JOB:
        return { accepted: this.sourceJobs.cancel(String(p.jobId || '')) }
      case IPC_CHANNELS.SOURCE_SET_SKIP_ARCHIVED: {
        const id = String(p.id)
        if (this.sourceJobs.forSource(id)) throw new Error('请先结束该目录的扫描或提炼')
        if (typeof p.skipArchived !== 'boolean') throw new Error('请选择是否跳过归档目录')
        const source = this.repos.kb.setSkipArchived(id, p.skipArchived)
        this.discardWatchChanges(id)
        this.watcher.watchSource(source)
        return source
      }
      case IPC_CHANNELS.SOURCE_PREVIEW_SCAN: {
        const rootPath = String(p.rootPath || '')
        return this.sourceJobs.run('folder_preview', { id: '', name: path.basename(rootPath), requestId }, job =>
          previewDirectoryScan({
            rootPath,
            skipArchived: p.skipArchived !== false,
            recursive: p.recursive !== false,
            includeExts: Array.isArray(p.includeExts) ? (p.includeExts as string[]) : undefined,
            excludeRules: typeof p.excludeRules === 'string' ? p.excludeRules : undefined
          }, job.signal))
      }
      case IPC_CHANNELS.SOURCE_ARCHIVE: {
        const source = this.repos.kb.getSource(String(p.sourceId))
        if (!source) throw new Error('资料源不存在')
        if (p.action === 'enable') {
          if (this.sourceJobs.forSource(source.id)) throw new Error('请先结束该目录的扫描或提炼')
          if (!source.mixed) this.archive.enable(source, {useAi:p.useAi === true,autoMatch:false}, true)
          return this.archive.run(this.repos.kb.getSource(source.id)!, {action:'scan'})
        }
        const result = await this.archive.run(source,p)
        if (p.action === 'cancel') this.discardWatchChanges(source.id)
        return result
      }
      case IPC_CHANNELS.SOURCE_LIST:
        return this.repos.kb.listSources()
      case IPC_CHANNELS.SOURCE_LIST_FILES:
        return this.repos.kb.listCatalogedFiles(String(p.sourceId))
      case IPC_CHANNELS.SOURCE_LIST_KEY_DOCS:
        return this.repos.kb.listKeyDocuments({
          projectId: typeof p.projectId === 'string' && p.projectId ? p.projectId : undefined,
          sourceId: typeof p.sourceId === 'string' && p.sourceId ? p.sourceId : undefined,
          includeReference: Boolean(p.includeReference)
        })
      case IPC_CHANNELS.SOURCE_LIST_DEMOTED_DOCS:
        return this.repos.kb.listDemotedDocuments({
          projectId: typeof p.projectId === 'string' && p.projectId ? p.projectId : undefined,
          sourceId: typeof p.sourceId === 'string' && p.sourceId ? p.sourceId : undefined
        })
      case IPC_CHANNELS.SOURCE_UPDATE_FILE_ROLE: {
        const rawFileIds = Array.isArray(p.rawFileIds)
          ? (p.rawFileIds as unknown[]).filter((x): x is string => typeof x === 'string')
          : []
        const docRole = p.docRole as FileDocRole
        if (!rawFileIds.length) throw new Error('请选择需要调整的文档')
        if (docRole !== 'key' && docRole !== 'reference' && docRole !== 'noise') throw new Error('无效的文档角色')
        const result = this.repos.kb.updateDocRoles({ rawFileIds, docRole, archiveCards: p.archiveCards === true })
        this.repos.settings.logAudit('source:updateFileRole', 'raw_file', null, {
          docRole,
          files: rawFileIds.length,
          archivedCards: result.archivedCards
        })
        return result
      }
      case IPC_CHANNELS.SOURCE_GET_FILE_CONTENT: {
        const rawFileId = String(p.rawFileId || '')
        const file = this.repos.kb.getCatalogedFileById(rawFileId)
        if (!file) throw new Error('未找到指定文档记录')
        this.repos.kb.assertReadableVersion(file)
        let chunks = this.repos.kb.getFileChunksWithMeta(rawFileId)
        if (chunks.length === 0 && fs.existsSync(file.absPath)) {
          const parsed = await parseLocalFile(file.absPath, file.relPath)
          this.repos.kb.replaceFileChunks(rawFileId, parsed.chunks)
          chunks = this.repos.kb.getFileChunksWithMeta(rawFileId)
        }
        const fullText = chunks
          .map((c) => (c.originAnchor ? `【${c.originAnchor}】\n${c.content}` : c.content))
          .join('\n\n')
        const richPreview = await buildDocumentRichPreview(file.absPath, chunks)
        return {
          file,
          chunks,
          fullText,
          totalChars: fullText.length,
          richPreview
        }
      }
      case IPC_CHANNELS.SOURCE_CURATE_FILES: {
        const src = this.repos.kb.getSource(String(p.sourceId))
        if (!src) throw new Error('资料源不存在')
        const rawFileIds = Array.isArray(p.rawFileIds) ? (p.rawFileIds as string[]) : []
        const report = await this.sourceJobs.run('card_extract', src, job => src.mixed
          ? this.archive.curate(src, rawFileIds, p.useLlm !== false, job)
          : curateSelectedFiles(this.repos, this.gateway, src, rawFileIds, { ...job, useLlm: p.useLlm !== false }))
        return { source: this.repos.kb.getSource(src.id)!, report }
      }
      case IPC_CHANNELS.PPT_OCR_DETECT: return { ...await (await import('./ingestion/parsers/presentation')).detectPptOcrSupport(typeof p.sample === 'string' ? p.sample : ''), platform: process.platform }
      case IPC_CHANNELS.PPT_OCR_INSTALL: return (await import('./ingestion/parsers/presentation')).installPptOcr()
      case IPC_CHANNELS.SOURCE_CREATE: {
        const mixed = p.tier === 'mixed'
        const parsed = SourceCreateSchema.parse(mixed ? {...p,tier:'personal',productId:null,projectId:null} : p)
        const existing = this.repos.kb.listSources().find(s => (mixed || s.mixed) && path.resolve(s.rootPath) === path.resolve(parsed.rootPath))
        if (existing) return { source: existing, alreadyMounted: true }
        const src = this.dbCtx.db.transaction(() => {
          const created = this.repos.kb.createSource(parsed)
          if (mixed) this.archive.enable(created, {useAi:p.useAi !== false, pptOcr:p.pptOcr === true,
            autoCreate:p.autoCreate === true, autoMatch:p.autoMatch !== false, autoExtract:p.autoExtract === true})
          return this.repos.kb.getSource(created.id)!
        })()
        this.watcher.watchSource(src)
        if (mixed) return { source:src }
        // All catalog scans stay zero-token by default (strict local catalog +
        // rule screening); AI classification runs only on explicit user actions.
        return this.scanSource(src, { ...p, pptOnly: false, useLlm: false }, requestId)
      }
      case IPC_CHANNELS.SOURCE_SYNC_NOW: {
        const src = this.repos.kb.getSource(String(p.id))
        if (!src) throw new Error('资料源不存在')
        if (src.mixed) throw new Error('请在「整理与提炼」中刷新混合目录')
        return this.scanSource(src, p)
      }
      case IPC_CHANNELS.SOURCE_REMOVE:
        if (this.sourceJobs.forSource(String(p.id))) throw new Error('请先取消该目录的任务或等待结束')
        this.changedDuringJob.delete(String(p.id))
        this.watcher.unwatchSource(String(p.id))
        this.repos.kb.removeSource(String(p.id))
        return { removed: true }

      // ==================== Knowledge Base ====================
      case IPC_CHANNELS.KB_LIBRARY_CHANGE:
        return this.library.change(p)
      case IPC_CHANNELS.KB_ORGANIZE:
        return this.library.organize(p.ids, p.previous)
      case IPC_CHANNELS.KB_COMPOSE:
        return this.library.compose(p)
      case IPC_CHANNELS.KB_APPLY_COMPOSITION:
        return this.library.confirm(p)
      case IPC_CHANNELS.KB_LIST_CARDS:
        return this.repos.kb.listCards({
          tier: (p.tier as KnowledgeTier | 'all') || 'all',
          projectId: typeof p.projectId === 'string' ? p.projectId : undefined,
          cardType: (p.cardType as KnowledgeCardType | 'all') || 'all',
          search: typeof p.search === 'string' ? p.search : undefined
        })
      case IPC_CHANNELS.KB_GET_CARD:
        return this.repos.kb.getCard(String(p.id))
      case IPC_CHANNELS.KB_CREATE_CARD:
        return this.repos.kb.createCard({
          tier: (p.tier as KnowledgeTier) || 'personal',
          projectId: typeof p.projectId === 'string' ? p.projectId : null,
          productId: typeof p.productId === 'string' ? p.productId : null,
          cardType: (p.cardType as KnowledgeCardType) || '案例经验',
          title: String(p.title || '个人写作习惯').trim(),
          content: String(p.content || '').trim(),
          originLabel: String(p.originLabel || 'AI 命令栏记住'),
          status: 'active',
          confidence: 100
        })
      case IPC_CHANNELS.KB_UPDATE_CARD:
        return this.repos.kb.updateCard(String(p.id), p.patch as Record<string, unknown>)
      case IPC_CHANNELS.KB_CLASSIFY_DOCS_BATCH: {
        const ids = Array.isArray(p.ids)
          ? (p.ids as unknown[]).filter((x): x is string => typeof x === 'string').slice(0, CLASSIFY_BATCH_SIZE)
          : []
        if (!ids.length) throw new Error('请选择需要重新分类的文档')
        const batchIndex = typeof p.batchIndex === 'number' ? p.batchIndex : -1
        const result = await classifyDocBatch(this.repos, this.gateway, ids, {
          batchIndex,
          // Live stage feed for the reclassification dialog: the renderer
          // matches on batchIndex and renders prepare → model → parse.
          onStage: (stage, info) =>
            this.emitEvent(IPC_EVENTS.DOC_CLASSIFY_PROGRESS, { stage, batchIndex, ...info })
        })
        return { proposals: result.proposals, providerName: result.providerName }
      }
      case IPC_CHANNELS.KB_CLASSIFY_DOCS_APPLY: {
        const rawItems = Array.isArray(p.items) ? (p.items as Array<Record<string, unknown>>) : []
        const items = rawItems
          .filter((x) => x && typeof x.id === 'string' && typeof x.category === 'string' &&
            (x.method === 'ai' || x.method === 'manual') && (DOC_CATEGORIES as readonly string[]).includes(x.category as string))
          .map((x) => ({ id: x.id as string, category: x.category as string, method: x.method as 'ai' | 'manual' }))
        if (!items.length) throw new Error('没有需要应用的分类结果')
        const updated = this.repos.kb.applyDocCategories(items)
        this.repos.settings.logAudit('kb:classify', 'raw_file', null, {
          updated,
          manual: items.filter((i) => i.method === 'manual').length
        })
        return { updated }
      }
      case IPC_CHANNELS.KB_CONFIRM_CARD: {
        const cardId = String(p.id)
        const existing = this.repos.kb.getCard(cardId)
        if (!existing) throw new Error('知识卡片不存在')
        const resolution = String(p.resolution || '').trim()
        const targetType = (p.targetType as KnowledgeCardType) || '关键决策'
        const confirmer = String(p.confirmer || '').trim()
        const dateStr = new Date().toISOString().slice(0, 10)
        const nextContent = resolution
          ? `${existing.content}\n\n【确认结论 · ${dateStr}${confirmer ? ` · ${confirmer}` : ''}】${resolution}`
          : existing.content
        const updated = this.repos.kb.updateCard(cardId, {
          title: typeof p.title === 'string' && p.title.trim() ? p.title.trim() : existing.title,
          content: nextContent,
          cardType: targetType,
          status: 'active',
          versionLabel: `已确认 · ${dateStr}`
        })
        this.repos.settings.logAudit('kb:confirm', 'knowledge_card', cardId, {
          fromType: existing.cardType,
          toType: targetType
        })
        return updated
      }
      case IPC_CHANNELS.KB_ARCHIVE_CARD:
        return this.repos.kb.updateCard(String(p.id), {
          status: 'archived',
          versionLabel: `已归档 · ${new Date().toISOString().slice(0, 10)}`
        })
      case IPC_CHANNELS.KB_CARD_TO_TODO: {
        const card = this.repos.kb.getCard(String(p.id))
        if (!card) throw new Error('知识卡片不存在')
        const project = typeof p.projectId === 'string' ? this.repos.projects.getProject(p.projectId) : null
        return this.repos.plan.createTodo({
          projectId: project && isWorkspaceCard(project, card) ? project.id : card.projectId,
          title: `确认知识项：${card.title}`,
          dueDate:
            typeof p.dueDate === 'string' && p.dueDate
              ? p.dueDate
              : new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10),
          sourceType: 'qa',
          refType: null,
          refId: card.id
        })
      }
      case IPC_CHANNELS.KB_BATCH_CONFIRM_CARDS: {
        const ids = Array.isArray(p.ids) ? (p.ids as string[]) : []
        const resolution = String(p.resolution || '').trim()
        const targetType = (p.targetType as KnowledgeCardType) || '关键决策'
        const confirmer = String(p.confirmer || '').trim()
        const dateStr = new Date().toISOString().slice(0, 10)
        let confirmed = 0
        for (const id of ids) {
          const existing = this.repos.kb.getCard(String(id))
          if (!existing) continue
          const nextContent = resolution
            ? `${existing.content}\n\n【确认结论 · ${dateStr}${confirmer ? ` · ${confirmer}` : ''}】${resolution}`
            : existing.content
          this.repos.kb.updateCard(existing.id, {
            content: nextContent,
            cardType: targetType,
            status: 'active',
            versionLabel: `已确认 · ${dateStr}`
          })
          confirmed++
        }
        this.repos.settings.logAudit('kb:batch_confirm', 'knowledge_card', null, {
          confirmed,
          targetType
        })
        return { confirmed }
      }
      case IPC_CHANNELS.KB_BATCH_ARCHIVE_CARDS: {
        const ids = Array.isArray(p.ids) ? (p.ids as string[]) : []
        const dateStr = new Date().toISOString().slice(0, 10)
        let archived = 0
        for (const id of ids) {
          const existing = this.repos.kb.getCard(String(id))
          if (!existing) continue
          this.repos.kb.updateCard(existing.id, {
            status: 'archived',
            versionLabel: `已归档 · ${dateStr}`
          })
          archived++
        }
        this.repos.settings.logAudit('kb:batch_archive', 'knowledge_card', null, { archived })
        return { archived }
      }
      case IPC_CHANNELS.KB_BATCH_CARDS_TO_TODO: {
        const ids = Array.isArray(p.ids) ? (p.ids as string[]) : []
        const dueDate =
          typeof p.dueDate === 'string' && p.dueDate
            ? p.dueDate
            : new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10)
        const project = typeof p.projectId === 'string' ? this.repos.projects.getProject(p.projectId) : null
        let created = 0
        for (const id of ids) {
          const card = this.repos.kb.getCard(String(id))
          if (!card) continue
          this.repos.plan.createTodo({
            projectId: project && isWorkspaceCard(project, card) ? project.id : card.projectId,
            title: `确认知识项：${card.title}`,
            dueDate,
            sourceType: 'qa',
            refType: null,
            refId: card.id
          })
          created++
        }
        return { created }
      }
      case IPC_CHANNELS.KB_LIST_QUEUE:
        return this.repos.kb.listQueue()
      case IPC_CHANNELS.KB_REVIEW_QUEUE:
        return this.repos.kb.reviewQueueItem(
          String(p.id),
          p.action === 'reject' ? 'reject' : 'approve',
          p.edit as { title?: string; content?: string } | undefined
        )
      case IPC_CHANNELS.KB_BATCH_APPROVE_QUEUE:
        return {
          approved: this.repos.kb.batchApproveQueue(
            Array.isArray(p.ids) ? (p.ids as string[]) : undefined
          )
        }
      case IPC_CHANNELS.KB_BATCH_REJECT_QUEUE:
        return {
          rejected: this.repos.kb.batchRejectQueue(
            Array.isArray(p.ids) ? (p.ids as string[]) : undefined
          )
        }
      case IPC_CHANNELS.KB_LIST_CONFLICTS:
        return this.repos.kb.listConflicts(p.status === 'resolved' ? 'resolved' : 'open')
      case IPC_CHANNELS.KB_PREVIEW_CONFLICT_MERGE:
        return previewConflictMerge(this.repos, this.gateway, String(p.id))
      case IPC_CHANNELS.KB_RESOLVE_CONFLICT: {
        const { id, mode, note, draft } = ConflictResolutionSchema.parse(p)
        const cf = this.repos.kb.resolveConflict(id, mode, note, draft)
        if (mode === 'todo') {
          this.repos.plan.createTodo({
            projectId: cf.projectId,
            title: `跟进知识冲突：${cf.businessObject}`,
            dueDate: new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10),
            sourceType: 'conflict',
            refType: 'conflict',
            refId: cf.id
          })
        }
        return cf
      }
      case IPC_CHANNELS.KB_EXTRACT_PERSONAL:
        return extractPersonalKnowledge(this.repos, this.gateway, p.cardIds, p.providerId)
      case IPC_CHANNELS.KB_CONFIRM_PERSONAL:
        return this.dbCtx.db.transaction(() => confirmPersonalKnowledge(this.repos, p.drafts))()
      case IPC_CHANNELS.KB_PREVIEW_PROMOTE:
        return buildPromotePreview(this.repos, String(p.cardId))
      case IPC_CHANNELS.KB_CONFIRM_PROMOTE:
        return this.dbCtx.db.transaction(() => confirmPromoteCard(this.repos, {
          sourceCardId: String(p.sourceCardId),
          title: String(p.title),
          content: String(p.content),
          cardType: p.cardType as KnowledgeCardType | undefined
        }))()
      case IPC_CHANNELS.KB_GET_PERSONAL_PROFILE:
        return this.repos.kb.getPersonalProfile()

      // ==================== Templates ====================
      case IPC_CHANNELS.TEMPLATE_LIST:
        return this.repos.templates.listTemplates(p.groupLine as never)
      case IPC_CHANNELS.TEMPLATE_GET:
        return this.repos.templates.getTemplate(String(p.id))
      case IPC_CHANNELS.TEMPLATE_SAVE_VERSION: {
        const parsed = TemplateSaveSchema.parse(p)
        return this.repos.templates.saveVersion(parsed)
      }
      case IPC_CHANNELS.TEMPLATE_DELETE:
        this.repos.templates.deleteTemplate(String(p.id))
        return { deleted: true }
      case IPC_CHANNELS.TEMPLATE_PARSE_SAMPLE:
        return parseSampleToTemplateDraft(this.repos, this.gateway, this.dataDir, {
          filePath: typeof p.filePath === 'string' ? p.filePath : undefined,
          fileName: typeof p.fileName === 'string' ? p.fileName : undefined,
          rawText: typeof p.rawText === 'string' ? p.rawText : undefined,
          parseMode: p.parseMode === 'induce' ? 'induce' : 'exact',
          bindMaster: p.bindMaster !== false,
          autoMask: p.autoMask !== false
        })
      case IPC_CHANNELS.TEMPLATE_EXTRACT_FROM_DELIVERABLE: {
        const d = this.repos.deliverables.getDeliverable(String(p.deliverableId))
        if (!d) throw new Error('交付物不存在')
        const base = this.repos.templates.getTemplate(d.templateId)!
        const sections =
          d.content.sections && d.content.sections.length > 0
            ? d.content.sections.map((s) => ({ title: s.title, guide: '从成稿提取的章节编写说明', req: true }))
            : base.sections
        return {
          name: `${d.title.slice(0, 14)} · 提取模板`,
          groupLine: base.groupLine,
          mode: d.mode,
          description: `从交付物《${d.title}》V${d.currentVersionNum} 提取的六要素配置模板`,
          sections,
          fields: base.fields,
          rulesText: base.rulesText,
          sampleText: base.sampleText,
          formatConfig: base.formatConfig,
          checks: base.checks
        }
      }
      case IPC_CHANNELS.TEMPLATE_GET_HABIT_SUGGESTIONS:
        return this.repos.templates.getHabitSuggestions()
      case IPC_CHANNELS.TEMPLATE_APPLY_HABIT_SUGGESTION:
        return this.repos.templates.applyHabitSuggestion(
          String(p.templateId),
          String(p.ruleAddition),
          String(p.checkAddition)
        )

      // ==================== Deliverables & Generation ====================
      case IPC_CHANNELS.DELIVERABLE_LIST:
        return this.repos.deliverables.listDeliverables({
          projectId: typeof p.projectId === 'string' ? p.projectId : undefined,
          search: typeof p.search === 'string' ? p.search : undefined
        })
      case IPC_CHANNELS.DELIVERABLE_GET:
        return this.repos.deliverables.getDeliverable(String(p.id))
      case IPC_CHANNELS.DELIVERABLE_SAVE_CONTENT: {
        const id = String(p.id)
        const existing = this.repos.deliverables.getDeliverable(id)
        if (!existing) throw new Error('交付物不存在')
        const nextContent = p.content as DeliverableContent
        // Track significant section edits for template habit optimization
        if (existing.content.sections && nextContent.sections) {
          existing.content.sections.forEach((oldSec, i) => {
            const newSec = nextContent.sections?.[i]
            if (newSec && oldSec.body !== newSec.body && oldSec.body.length > 0) {
              const ratio = Math.min(1, Math.abs(newSec.body.length - oldSec.body.length) / Math.max(20, oldSec.body.length) + 0.25)
              this.repos.templates.recordEditFeedback({
                templateId: existing.templateId,
                deliverableId: existing.id,
                sectionTitle: oldSec.title,
                originalText: oldSec.body,
                editedText: newSec.body,
                editRatio: ratio
              })
            }
          })
        }
        const tpl = this.repos.templates.getTemplate(existing.templateId)!
        const otherClients = this.repos.projects.getOtherProjectClients(existing.projectId)
        const { qaResult, openItems } = runDeterministicQaCheck({
          content: nextContent,
          mode: existing.mode,
          template: tpl,
          citations: existing.citations,
          otherProjectClients: otherClients,
          existingOpenItems: existing.openItems
        })
        return this.repos.deliverables.saveContent(id, {
          content: nextContent,
          openItems,
          qaResult,
          diffSummary: typeof p.diffSummary === 'string' ? p.diffSummary : undefined,
          bumpVersion: p.bumpVersion !== false
        })
      }
      case IPC_CHANNELS.DELIVERABLE_UPDATE_STATUS:
        return this.repos.deliverables.updateStatus(String(p.id), p.status as DeliverableStatus)
      case IPC_CHANNELS.DELIVERABLE_GET_VERSIONS:
        return this.repos.deliverables.getVersions(String(p.id))
      case IPC_CHANNELS.DELIVERABLE_ROLLBACK_VERSION:
        return this.repos.deliverables.rollbackVersion(String(p.id), Number(p.versionNum))
      case IPC_CHANNELS.DELIVERABLE_WRITE_BACK_KB: {
        const d = this.repos.deliverables.getDeliverable(String(p.id))
        if (!d) throw new Error('交付物不存在')
        const excerpt = extractFullTextFromContent(d.content).slice(0, 260)
        return this.repos.kb.createCard({
          tier: 'project',
          projectId: d.projectId,
          cardType: '业务规则',
          status: 'active',
          confidence: 95,
          title: `来自《${d.title}》的核心归纳规则`,
          content: excerpt || '已从交付物自动归纳回写至项目知识库。',
          originLabel: `工作台交付物 V${d.currentVersionNum}`,
          versionLabel: `V${d.currentVersionNum} 自动回写`
        })
      }
      case IPC_CHANNELS.GENERATION_DETECT_INTENT:
        return detectComposerIntent(this.repos, {
          text: String(p.text || ''),
          projectId: typeof p.projectId === 'string' ? p.projectId : undefined,
          templateId: typeof p.templateId === 'string' ? p.templateId : undefined
        })
      case IPC_CHANNELS.GENERATION_CLARIFY:
        return generateClarifyQuestions(this.repos, {
          projectId: String(p.projectId),
          templateId: String(p.templateId),
          requirement: String(p.requirement || ''),
          refCardIds: Array.isArray(p.refCardIds) ? (p.refCardIds as string[]) : []
        })
      case IPC_CHANNELS.GENERATION_START_STREAM: {
        const parsed = GenerationStartSchema.parse(p)
        const streamId = typeof p.streamId === 'string' ? p.streamId : `gen_${Date.now()}`
        const controller = new AbortController()
        this.activeAborts.set(streamId, controller)
        try {
          const created = await generateDeliverablePipeline(this.repos, this.gateway, parsed, {
            signal: controller.signal,
            onChunk: (sectionIndex, delta) =>
              this.emitEvent(IPC_EVENTS.GENERATION_CHUNK, { streamId, sectionIndex, delta }),
            onSectionDone: (sectionIndex, title, body) =>
              this.emitEvent(IPC_EVENTS.GENERATION_SECTION_DONE, { streamId, sectionIndex, title, body })
          })
          this.emitEvent(IPC_EVENTS.GENERATION_COMPLETED, { streamId, deliverableId: created.id })
          return created
        } finally {
          this.activeAborts.delete(streamId)
        }
      }
      case IPC_CHANNELS.GENERATION_ABORT: {
        const c = this.activeAborts.get(String(p.streamId || ''))
        if (c) c.abort()
        return { aborted: true }
      }
      case IPC_CHANNELS.GENERATION_REWRITE_SECTION:
        return rewriteDeliverableSection(this.repos, this.gateway, {
          deliverableId: String(p.deliverableId),
          sectionIndex: Number(p.sectionIndex),
          action: p.action === 'expand' ? 'expand' : 'rewrite'
        })
      case IPC_CHANNELS.GENERATION_RUN_QA: {
        const d = this.repos.deliverables.getDeliverable(String(p.id))
        if (!d) throw new Error('交付物不存在')
        const tpl = this.repos.templates.getTemplate(d.templateId)!
        const otherClients = this.repos.projects.getOtherProjectClients(d.projectId)
        const upstreamReqs = d.upstreamIds.flatMap((uid) => {
          const up = this.repos.deliverables.getDeliverable(uid)
          return up ? extractReqIds(extractFullTextFromContent(up.content)) : []
        })
        const { qaResult, openItems } = runDeterministicQaCheck({
          content: d.content,
          mode: d.mode,
          template: tpl,
          citations: d.citations,
          otherProjectClients: otherClients,
          upstreamReqIds: upstreamReqs,
          existingOpenItems: d.openItems
        })
        return this.repos.deliverables.saveContent(d.id, {
          content: d.content,
          openItems,
          qaResult,
          bumpVersion: false
        })
      }

      // ==================== Built-in ppt-master ====================
      case IPC_CHANNELS.PPT_REDRAW_SLIDE: {
        const d = this.repos.deliverables.getDeliverable(String(p.deliverableId))
        if (!d || !d.content.slides) throw new Error('PPT 交付物不存在')
        const idx = Number(p.slideIndex)
        const slide = d.content.slides[idx]
        if (!slide) throw new Error('页码超出范围')
        const layouts: Array<'cards' | 'arch' | 'timeline' | 'kpi'> = ['cards', 'arch', 'timeline', 'kpi']
        const nextLayout =
          typeof p.layout === 'string'
            ? (p.layout as typeof slide.layout)
            : layouts[(layouts.indexOf(slide.layout as never) + 1) % layouts.length]
        const nextSlides = d.content.slides.map((s, i) =>
          i === idx ? { ...s, layout: nextLayout } : s
        )
        return this.repos.deliverables.saveContent(d.id, {
          content: { ...d.content, slides: nextSlides },
          diffSummary: `ppt-master 重绘 P${idx + 1} 版式为 ${nextLayout}`
        })
      }
      case IPC_CHANNELS.PPT_CONVERT_FROM_DELIVERABLE:
        return convertDeliverableToPpt(this.repos, String(p.deliverableId))
      case IPC_CHANNELS.PPT_GET_SKILL_CONFIG:
        return this.repos.settings.getSettings().pptSkill
      case IPC_CHANNELS.PPT_UPDATE_SKILL_CONFIG: {
        const cur = this.repos.settings.getSettings()
        return this.repos.settings.updateSettings({
          pptSkill: {
            ...cur.pptSkill,
            ...(p as Partial<typeof cur.pptSkill>)
          }
        }).pptSkill
      }

      // ==================== Export ====================
      case IPC_CHANNELS.EXPORT_DELIVERABLE: {
        const d = this.repos.deliverables.getDeliverable(String(p.id))
        if (!d) throw new Error('交付物不存在')
        const tpl = this.repos.templates.getTemplate(d.templateId)
        const settings = this.repos.settings.getSettings()
        const exportDir =
          typeof p.targetDir === 'string' && p.targetDir
            ? p.targetDir
            : path.join(this.dataDir, 'exports')
        return exportDeliverableToFile(d, p.format as ExportFormat, exportDir, {
          includeRefs: p.includeRefs !== false,
          includeMeta: p.includeMeta !== false,
          slideIdx: typeof p.slideIdx === 'number' ? p.slideIdx : 0,
          pdfFont: settings.pdfFont,
          watermark: tpl?.formatConfig.watermark,
          landscape: tpl?.formatConfig.pdfOrient === 'landscape'
        })
      }
      case IPC_CHANNELS.EXPORT_PLAN_TASKS: {
        const tasks = this.repos.plan.listTasks({
          projectId: typeof p.projectId === 'string' ? p.projectId : undefined,
          priority: (p.priority as PlanPriority | 'all') || 'all',
          status: (p.status as PlanStatus | 'all') || 'all',
          search: typeof p.search === 'string' ? p.search : undefined
        })
        const projects = this.repos.projects.listProjects(true)
        const settings = this.repos.settings.getSettings()
        const exportDir =
          typeof p.targetDir === 'string' && p.targetDir
            ? p.targetDir
            : path.join(this.dataDir, 'exports')
        return exportPlanTasksToFile(
          tasks,
          projects,
          p.format as ExportFormat,
          exportDir,
          settings.pdfFont
        )
      }

      // ==================== Plan & Todos ====================
      case IPC_CHANNELS.PLAN_LIST_TASKS:
        return this.repos.plan.listTasks({
          projectId: typeof p.projectId === 'string' ? p.projectId : undefined,
          priority: (p.priority as PlanPriority | 'all') || 'all',
          status: (p.status as PlanStatus | 'all') || 'all',
          search: typeof p.search === 'string' ? p.search : undefined
        })
      case IPC_CHANNELS.PLAN_UPSERT_TASK: {
        const parsed = PlanTaskUpsertSchema.parse(p)
        return this.repos.plan.upsertTask(parsed)
      }
      case IPC_CHANNELS.PLAN_DELETE_TASK:
        this.repos.plan.deleteTask(String(p.id))
        return { deleted: true }
      case IPC_CHANNELS.PLAN_EXTRACT_PREVIEW:
        return previewPlanExtraction(this.repos, this.gateway, String(p.rawFileId || ''))
      case IPC_CHANNELS.PLAN_IMPORT_TASKS: {
        const projectId = String(p.projectId || '')
        if (!projectId) throw new Error('请选择归属项目')
        const drafts = Array.isArray(p.tasks) ? (p.tasks as Record<string, unknown>[]) : []
        if (!drafts.length) throw new Error('没有需要导入的计划任务')
        let created = 0
        let skipped = 0
        for (const draft of drafts) {
          const parsed = PlanTaskUpsertSchema.safeParse({ ...draft, projectId })
          if (!parsed.success) {
            skipped++
            continue
          }
          this.repos.plan.upsertTask(parsed.data)
          created++
        }
        this.repos.settings.logAudit('plan:import', 'plan_task', null, {
          created,
          skipped,
          source: String(p.sourceRelPath || '')
        })
        return { created, skipped }
      }
      case IPC_CHANNELS.PLAN_GENERATE_WEEKLY_REPORT:
        return {
          markdown: generateWeeklyReportMarkdown(
            this.repos,
            typeof p.projectId === 'string' ? p.projectId : undefined
          )
        }
      case IPC_CHANNELS.TODO_LIST:
        return this.repos.plan.listTodos({
          projectId: typeof p.projectId === 'string' ? p.projectId : undefined,
          done: typeof p.done === 'boolean' ? p.done : undefined
        })
      case IPC_CHANNELS.TODO_CREATE: {
        const parsed = TodoCreateSchema.parse(p)
        return this.repos.plan.createTodo(parsed)
      }
      case IPC_CHANNELS.TODO_TOGGLE:
        return this.repos.plan.toggleTodo(String(p.id))
      case IPC_CHANNELS.TODO_DELETE:
        this.repos.plan.deleteTodo(String(p.id))
        return { deleted: true }
      case IPC_CHANNELS.TODO_CONVERT_FROM_OPEN_ITEM: {
        const d = this.repos.deliverables.getDeliverable(String(p.deliverableId))
        if (!d) throw new Error('交付物不存在')
        const openId = String(p.openItemId)
        const target = d.openItems.find((o) => o.id === openId)
        if (!target) throw new Error('待确认项不存在')
        const todo = this.repos.plan.createTodo({
          projectId: d.projectId,
          title: target.text,
          dueDate: new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10),
          sourceType: 'qa',
          refType: 'deliverable',
          refId: d.id
        })
        const nextOpen = d.openItems.map((o) =>
          o.id === openId ? { ...o, converted: true, todoId: todo.id } : o
        )
        const updatedDeliv = this.repos.deliverables.saveContent(d.id, {
          content: d.content,
          openItems: nextOpen,
          bumpVersion: false
        })
        return { todo, deliverable: updatedDeliv }
      }

      // ==================== Models & Settings ====================
      case IPC_CHANNELS.MODEL_LIST_PROVIDERS:
        return this.listModelProviders()
      case IPC_CHANNELS.MODEL_UPSERT_PROVIDER: {
        const parsed = ProviderUpsertSchema.parse(p)
        const { type, id } = parsed
        const name = parsed.name.trim()
        if (!name) throw new Error('请填写模型显示名称')
        const previous = id ? this.repos.settings.getProvider(id) : undefined
        if (id && !previous) throw new Error('模型配置已不存在，请刷新后重试')
        let config = parsed.config
        let encrypted: string | undefined
        if (isCloudProtocol(type)) {
          const endpoint = baseUrl(config.endpoint)
          const model = typeof config.model === 'string' ? config.model.trim() : ''
          const issue = cloudConfigIssue(endpoint, model)
          if (issue) throw new Error(issue)
          // Never serialize the form or the API key as provider configuration.
          config = { endpoint, model, timeoutMs: previous?.config.timeoutMs ?? 120000,
            maxConcurrency: previous?.config.maxConcurrency ?? 4 }
          const key = parsed.apiKey?.trim()
          if (key) {
            encrypted = await this.encryptSecret(key)
            if (!encrypted) throw new Error('系统密钥存储不可用，未保存模型。请解锁系统密钥链后重试。')
          } else if (!canReuseKey(previous, type, endpoint)) {
            throw new Error(previous?.hasApiKey ? '协议或地址已变更，请重新填写 API Key' : '请填写 API Key')
          }
        } else if (previous && isCloudProtocol(previous.type)) {
          throw new Error('请单独添加本地模型')
        }
        return this.repos.settings.upsertProvider({
          id, name, type, config, apiKeyEncrypted: encrypted, isDefault: parsed.isDefault,
          maskEnabled: parsed.maskEnabled ?? previous?.maskEnabled ?? isCloudProtocol(type),
          status: isCloudProtocol(type) ? 'configured' : undefined
        })
      }
      case IPC_CHANNELS.MODEL_DELETE_PROVIDER:
        this.repos.settings.deleteProvider(String(p.id))
        return { deleted: true }
      case IPC_CHANNELS.MODEL_SET_DEFAULT:
        return this.repos.settings.setDefaultProvider(String(p.id))
      case IPC_CHANNELS.MODEL_TEST_CONNECTION:
        return this.gateway.testConnection(String(p.id))
      case IPC_CHANNELS.MODEL_GET_TASK_ROUTES:
        return this.repos.settings.getTaskRoutes()
      case IPC_CHANNELS.MODEL_SET_TASK_ROUTE:
        return this.repos.settings.setTaskRoute(
          p.taskType as TaskRouteType,
          String(p.providerId),
          typeof p.modelOverride === 'string' ? p.modelOverride : null
        )
      case IPC_CHANNELS.SETTINGS_GET_ALL:
        return this.repos.settings.getSettings()
      case IPC_CHANNELS.SETTINGS_UPDATE:
        return this.repos.settings.updateSettings(p as Record<string, unknown>)

      // ==================== Global AI Assistant ====================
      case IPC_CHANNELS.ASSISTANT_LIST_SESSIONS:
        return this.repos.plan.listAssistantSessions()
      case IPC_CHANNELS.ASSISTANT_CREATE_SESSION:
        return this.repos.plan.createAssistantSession({
          title: typeof p.title === 'string' ? p.title : undefined,
          mode: p.mode === 'debug' ? 'debug' : 'qa',
          scope: (p.scope as 'project' | 'product' | 'personal' | 'all') || 'all',
          contextPage: typeof p.contextPage === 'string' ? p.contextPage : null,
          contextKbTab: typeof p.contextKbTab === 'string' ? p.contextKbTab : null,
          contextProjectId: typeof p.contextProjectId === 'string' ? p.contextProjectId : null,
          contextDeliverableId:
            typeof p.contextDeliverableId === 'string' ? p.contextDeliverableId : null,
          contextFocusDoc:
            p.contextFocusDoc && typeof p.contextFocusDoc === 'object'
              ? (p.contextFocusDoc as { rawFileId: string; title: string; category: string })
              : null
        })
      case IPC_CHANNELS.ASSISTANT_UPDATE_SESSION:
        return this.repos.plan.updateAssistantSession(
          String(p.id),
          (p.patch as Record<string, unknown>) || {}
        )
      case IPC_CHANNELS.ASSISTANT_DELETE_SESSION:
        this.repos.plan.deleteAssistantSession(String(p.id))
        return { deleted: true }
      case IPC_CHANNELS.ASSISTANT_LIST_MESSAGES:
        return this.repos.plan.listAssistantMessages(
          200,
          typeof p.sessionId === 'string' ? p.sessionId : undefined
        )
      case IPC_CHANNELS.ASSISTANT_CLEAR_HISTORY:
        this.repos.plan.clearAssistantMessages(
          typeof p.sessionId === 'string' ? p.sessionId : undefined
        )
        return { cleared: true }
      case IPC_CHANNELS.ASSISTANT_SUGGEST_PROMPTS:
        return generateContextualSuggestions(this.repos, this.gateway, {
          activePage: String(p.activePage || 'projects'),
          kbTab: typeof p.kbTab === 'string' ? p.kbTab : undefined,
          activeProjectId: typeof p.activeProjectId === 'string' ? p.activeProjectId : null,
          activeDeliverableId:
            typeof p.activeDeliverableId === 'string' ? p.activeDeliverableId : null,
          drawerMode: p.drawerMode === 'debug' ? 'debug' : 'qa',
          recentActions: Array.isArray(p.recentActions)
            ? (p.recentActions as Array<{ ts: string; action: string }>)
            : [],
          inputDraft: typeof p.inputDraft === 'string' ? p.inputDraft : undefined,
          forceRefresh: Boolean(p.forceRefresh),
          useLlm: p.useLlm !== false
        })
      case IPC_CHANNELS.ASSISTANT_BUILD_CANVAS:
        return buildDynamicCanvas(this.repos, this.gateway, {
          prompt: String(p.prompt || ''),
          activePage: typeof p.activePage === 'string' ? p.activePage : undefined,
          kbTab: typeof p.kbTab === 'string' ? p.kbTab : undefined,
          activeProjectId: typeof p.activeProjectId === 'string' ? p.activeProjectId : null,
          activeDeliverableId:
            typeof p.activeDeliverableId === 'string' ? p.activeDeliverableId : null,
          templateId: typeof p.templateId === 'string' ? p.templateId : null,
          recentActions: Array.isArray(p.recentActions)
            ? (p.recentActions as Array<{ ts: string; action: string }>)
            : [],
          useLlm: p.useLlm !== false
        })
      case IPC_CHANNELS.ASSISTANT_SEND_STREAM: {
        const mode = p.mode === 'debug' ? 'debug' : 'qa'
        const scope = (p.scope as 'project' | 'product' | 'personal' | 'all') || 'project'
        const projectId = typeof p.projectId === 'string' ? p.projectId : null
        const question = String(p.question || '').trim()
        if (!question) throw new Error('请输入问题')

        const reqSessionId = typeof p.sessionId === 'string' && p.sessionId ? p.sessionId : undefined
        const sess =
          (reqSessionId ? this.repos.plan.getAssistantSession(reqSessionId) : null) ||
          this.repos.plan.ensureDefaultSession()

        // Auto-name session from first user message if still using generic title
        const isGenericTitle = /^(工作台 AI 助手|新对话 #\d+|默认对话)$/.test(sess.title)
        const hasFocusDocParam = Object.prototype.hasOwnProperty.call(p, 'focusDoc')
        const focusDocObj =
          p.focusDoc && typeof p.focusDoc === 'object'
            ? (p.focusDoc as { rawFileId: string; title: string; category: string })
            : null
        this.repos.plan.updateAssistantSession(sess.id, {
          title: isGenericTitle ? question.slice(0, 22) : sess.title,
          mode,
          scope,
          contextPage: typeof p.activePage === 'string' ? p.activePage : sess.contextPage,
          contextKbTab: typeof p.kbTab === 'string' ? p.kbTab : sess.contextKbTab,
          contextProjectId: projectId ?? sess.contextProjectId,
          contextDeliverableId:
            typeof p.activeDeliverableId === 'string' && p.activeDeliverableId
              ? p.activeDeliverableId
              : sess.contextDeliverableId,
          contextFocusDoc: hasFocusDocParam ? focusDocObj : sess.contextFocusDoc
        })

        const userMsg = this.repos.plan.addAssistantMessage({
          sessionId: sess.id,
          mode,
          scope,
          projectId,
          role: 'user',
          content: question
        })

        const streamId = typeof p.streamId === 'string' ? p.streamId : `ast_${Date.now()}`
        const result = await runAssistantQuery(
          this.repos,
          this.gateway,
          {
            mode,
            scope,
            projectId,
            activePage: typeof p.activePage === 'string' ? p.activePage : undefined,
            kbTab: typeof p.kbTab === 'string' ? p.kbTab : undefined,
            focusRawFileId:
              typeof p.focusRawFileId === 'string' && p.focusRawFileId ? p.focusRawFileId : null,
            question,
            useLlm: p.useLlm !== false
          },
          (delta) => this.emitEvent(IPC_EVENTS.ASSISTANT_CHUNK, { streamId, delta })
        )

        const aiMsg = this.repos.plan.addAssistantMessage({
          sessionId: sess.id,
          mode,
          scope,
          projectId,
          role: 'assistant',
          content: result.content,
          citations: result.citations
        })
        this.emitEvent(IPC_EVENTS.ASSISTANT_DONE, { streamId, message: aiMsg })
        return { sessionId: sess.id, userMessage: userMsg, assistantMessage: aiMsg }
      }
      case IPC_CHANNELS.ASSISTANT_ARCHIVE_TROUBLESHOOT: {
        const projectId = String(p.projectId || this.repos.projects.listProjects()[0]?.id || '')
        const tpl = this.repos.templates.getTemplate('issue') || this.repos.templates.listTemplates()[0]
        const title = String(p.title || '问题排查报告（AI助手归档）')
        const contentText = String(p.content || '')
        const defProv = this.repos.settings.getDefaultProvider()
        const doc = this.repos.deliverables.createDeliverable({
          projectId,
          templateId: tpl.id,
          templateVersionId: tpl.currentVersionId,
          title,
          mode: 'doc',
          status: 'draft',
          modelUsed: defProv?.name || '本地 Claude Code CLI',
          inputs: { env: '测试/生产排查', severity: 'P1 严重' },
          content: {
            sections: [
              { title: '问题现象与影响范围', body: String(p.phenomenon || title) },
              { title: '历史案例与代码线索', body: contentText },
              { title: '根因分析与定位验证', body: '【待确认：请在验证环境补充实测日志确认最终根因】' },
              { title: '处置方案与防复发措施', body: '修复验证后建议将本案例经脱敏沉淀至个人通用层。' }
            ]
          },
          citations: [],
          diffSummary: '由全局 AI 助手「问题排查模式」一键归档'
        })
        return doc
      }

      default:
        throw new Error(`未知 IPC 信道: ${channel}`)
    }
  }
}

export type { PptThemeId }
