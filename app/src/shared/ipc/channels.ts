export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'CONFLICT_BLOCKED'
  | 'PROVIDER_UNAVAILABLE'
  | 'PROVIDER_TIMEOUT'
  | 'MODEL_OUTPUT_INVALID'
  | 'FS_PERMISSION_DENIED'
  | 'JOB_CANCELLED'
  | 'INTERNAL_ERROR'

export type IpcResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: ErrorCode; message: string; details?: unknown }

/** current is the file being processed. Only a terminal status ends the job. */
export interface SourceJobProgress {
  jobId: string
  requestId?: string
  sourceId: string
  name: string
  jobType: 'folder_scan' | 'folder_preview' | 'card_extract' | 'archive_scan'
  status: 'running' | 'cancelling' | 'cancelled' | 'done' | 'failed' | 'paused'
  current: number
  total: number
  file: string
  startedAt: number
  /**
   * 本地 0-Token 扫描静默标记：事件照常发出（供卡片同步状态与弹窗刷新），
   * 但渲染层不进入右下角任务队列，仅由卡片状态行的「正在扫描…」呈现。
   */
  silent?: boolean
}

/**
 * Emitted while the worker classifies one batch for the AI reclassification
 * dialog: the renderer matches `batchIndex` against its in-flight batch and
 * renders the stage (prepare → model → parse) plus the representative doc
 * names and engine name in real time.
 */
export interface DocClassifyProgressEvent {
  stage: 'prepare' | 'model' | 'parse'
  /** Batch index echoed back from the renderer's request payload. */
  batchIndex: number
  docCount: number
  /** File names of the docs in this batch, for the live "analyzing…" line. */
  docNames: string[]
  /** Model engine display name, known once the provider is resolved. */
  providerName?: string
}

export const IPC_CHANNELS = {
  // App & System
  APP_GET_BOOTSTRAP: 'app:getBootstrap',
  APP_PICK_DIRECTORY: 'app:pickDirectory',
  APP_PICK_FILE: 'app:pickFile',
  APP_OPEN_EXTERNAL_PATH: 'app:openExternalPath',
  APP_GLOBAL_SEARCH: 'app:globalSearch',
  APP_RESET_DEMO_DATA: 'app:resetDemoData',
  APP_CLEAR_DEMO_DATA: 'app:clearDemoData',
  APP_BACKUP_WORKSPACE: 'app:backupWorkspace',

  // Product & Project
  PRODUCT_LIST: 'product:list',
  PRODUCT_CREATE: 'product:create',
  PROJECT_LIST: 'project:list',
  PROJECT_GET: 'project:get',
  PROJECT_CREATE: 'project:create',
  PROJECT_UPDATE: 'project:update',
  PROJECT_REFRESH_PROFILE: 'project:refreshProfile',
  PROJECT_HANDOFF_TO_DELIVERY: 'project:handoffToDelivery',

  // Data Sources
  SOURCE_ACTIVE_JOBS: 'source:activeJobs',
  SOURCE_CANCEL_JOB: 'source:cancelJob',
  SOURCE_SET_SKIP_ARCHIVED: 'source:setSkipArchived',
  SOURCE_ARCHIVE: 'source:archive',
  SOURCE_PREVIEW_SCAN: 'source:previewScan',
  SOURCE_CREATE: 'source:create',
  SOURCE_LIST: 'source:list',
  SOURCE_LIST_FILES: 'source:listFiles',
  SOURCE_LIST_KEY_DOCS: 'source:listKeyDocs',
  SOURCE_LIST_DEMOTED_DOCS: 'source:listDemotedDocs',
  SOURCE_UPDATE_FILE_ROLE: 'source:updateFileRole',
  SOURCE_GET_FILE_CONTENT: 'source:getFileContent',
  SOURCE_CURATE_FILES: 'source:curateFiles',
  SOURCE_SYNC_NOW: 'source:syncNow',
  SOURCE_REMOVE: 'source:remove',

  // Knowledge Base
  KB_LIBRARY_CHANGE: 'kb:libraryChange',
  KB_ORGANIZE: 'kb:organize',
  KB_COMPOSE: 'kb:compose',
  KB_APPLY_COMPOSITION: 'kb:applyComposition',
  KB_LIST_CARDS: 'kb:listCards',
  KB_GET_CARD: 'kb:getCard',
  KB_CREATE_CARD: 'kb:createCard',
  KB_UPDATE_CARD: 'kb:updateCard',
  KB_CONFIRM_CARD: 'kb:confirmCard',
  KB_ARCHIVE_CARD: 'kb:archiveCard',
  KB_CARD_TO_TODO: 'kb:cardToTodo',
  KB_BATCH_CONFIRM_CARDS: 'kb:batchConfirmCards',
  KB_BATCH_ARCHIVE_CARDS: 'kb:batchArchiveCards',
  KB_BATCH_CARDS_TO_TODO: 'kb:batchCardsToTodo',
  KB_LIST_QUEUE: 'kb:listQueue',
  KB_REVIEW_QUEUE: 'kb:reviewQueue',
  KB_BATCH_APPROVE_QUEUE: 'kb:batchApproveQueue',
  KB_BATCH_REJECT_QUEUE: 'kb:batchRejectQueue',
  KB_LIST_CONFLICTS: 'kb:listConflicts',
  KB_PREVIEW_CONFLICT_MERGE: 'kb:previewConflictMerge',
  KB_RESOLVE_CONFLICT: 'kb:resolveConflict',
  KB_CLASSIFY_DOCS_BATCH: 'kb:classifyDocsBatch',
  KB_CLASSIFY_DOCS_APPLY: 'kb:classifyDocsApply',
  KB_EXTRACT_PERSONAL: 'kb:extractPersonal',
  KB_CONFIRM_PERSONAL: 'kb:confirmPersonal',
  KB_PREVIEW_PROMOTE: 'kb:previewPromote',
  KB_CONFIRM_PROMOTE: 'kb:confirmPromote',
  KB_GET_PERSONAL_PROFILE: 'kb:getPersonalProfile',

  // Templates
  TEMPLATE_LIST: 'template:list',
  TEMPLATE_GET: 'template:get',
  TEMPLATE_SAVE_VERSION: 'template:saveVersion',
  TEMPLATE_DELETE: 'template:delete',
  TEMPLATE_PARSE_SAMPLE: 'template:parseSample',
  TEMPLATE_EXTRACT_FROM_DELIVERABLE: 'template:extractFromDeliverable',
  TEMPLATE_GET_HABIT_SUGGESTIONS: 'template:getHabitSuggestions',
  TEMPLATE_APPLY_HABIT_SUGGESTION: 'template:applyHabitSuggestion',

  // Deliverables & Generation
  DELIVERABLE_LIST: 'deliverable:list',
  DELIVERABLE_GET: 'deliverable:get',
  DELIVERABLE_SAVE_CONTENT: 'deliverable:saveContent',
  DELIVERABLE_UPDATE_STATUS: 'deliverable:updateStatus',
  DELIVERABLE_GET_VERSIONS: 'deliverable:getVersions',
  DELIVERABLE_ROLLBACK_VERSION: 'deliverable:rollbackVersion',
  DELIVERABLE_WRITE_BACK_KB: 'deliverable:writeBackKB',
  GENERATION_DETECT_INTENT: 'generation:detectIntent',
  GENERATION_CLARIFY: 'generation:clarify',
  GENERATION_START_STREAM: 'generation:startStream',
  GENERATION_ABORT: 'generation:abort',
  GENERATION_REWRITE_SECTION: 'generation:rewriteSection',
  GENERATION_RUN_QA: 'generation:runQA',

  // Built-in ppt-master
  PPT_REDRAW_SLIDE: 'ppt:redrawSlide',
  PPT_CONVERT_FROM_DELIVERABLE: 'ppt:convertFromDeliverable',
  PPT_GET_SKILL_CONFIG: 'ppt:getSkillConfig',
  PPT_UPDATE_SKILL_CONFIG: 'ppt:updateSkillConfig',

  // Export
  EXPORT_DELIVERABLE: 'export:deliverable',
  EXPORT_PLAN_TASKS: 'export:planTasks',
  EXPORT_WEEKLY_REPORT: 'export:weeklyReport',

  // Plan & Todos
  PLAN_LIST_TASKS: 'plan:listTasks',
  PLAN_UPSERT_TASK: 'plan:upsertTask',
  PLAN_DELETE_TASK: 'plan:deleteTask',
  PLAN_EXTRACT_PREVIEW: 'plan:extractPreview',
  PLAN_IMPORT_TASKS: 'plan:importTasks',
  PLAN_GENERATE_WEEKLY_REPORT: 'plan:generateWeeklyReport',
  TODO_LIST: 'todo:list',
  TODO_CREATE: 'todo:create',
  TODO_TOGGLE: 'todo:toggle',
  TODO_DELETE: 'todo:delete',
  TODO_CONVERT_FROM_OPEN_ITEM: 'todo:convertFromOpenItem',

  // Models & Settings
  MODEL_LIST_PROVIDERS: 'model:listProviders',
  MODEL_UPSERT_PROVIDER: 'model:upsertProvider',
  MODEL_DELETE_PROVIDER: 'model:deleteProvider',
  MODEL_SET_DEFAULT: 'model:setDefault',
  MODEL_TEST_CONNECTION: 'model:testConnection',
  MODEL_GET_TASK_ROUTES: 'model:getTaskRoutes',
  MODEL_SET_TASK_ROUTE: 'model:setTaskRoute',
  SETTINGS_GET_ALL: 'settings:getAll',
  SETTINGS_UPDATE: 'settings:update',

  // AI Assistant
  ASSISTANT_LIST_SESSIONS: 'assistant:listSessions',
  ASSISTANT_CREATE_SESSION: 'assistant:createSession',
  ASSISTANT_UPDATE_SESSION: 'assistant:updateSession',
  ASSISTANT_DELETE_SESSION: 'assistant:deleteSession',
  ASSISTANT_LIST_MESSAGES: 'assistant:listMessages',
  ASSISTANT_SEND_STREAM: 'assistant:sendStream',
  ASSISTANT_ABORT: 'assistant:abort',
  ASSISTANT_ARCHIVE_TROUBLESHOOT: 'assistant:archiveTroubleshootReport',
  ASSISTANT_CLEAR_HISTORY: 'assistant:clearHistory',
  ASSISTANT_SUGGEST_PROMPTS: 'assistant:suggestPrompts',
  ASSISTANT_BUILD_CANVAS: 'assistant:buildCanvas',
  PPT_OCR_DETECT: 'ppt:ocrDetect',
  PPT_OCR_INSTALL: 'ppt:ocrInstall',
} as const

export type IpcChannel = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS]

export const IPC_EVENTS = {
  ARCHIVE_PROGRESS: 'event:archiveProgress',
  APP_SHORTCUT_TRIGGERED: 'app:shortcutTriggered',
  JOB_PROGRESS: 'job:progress',
  SOURCE_FILE_CHANGED: 'source:fileChanged',
  KB_QUEUE_UPDATED: 'kb:queueUpdated',
  KB_CONFLICT_DETECTED: 'kb:conflictDetected',
  /** Live stage progress of one AI doc-classification batch (kb:classifyDocsBatch). */
  DOC_CLASSIFY_PROGRESS: 'kb:docClassifyProgress',
  GENERATION_CHUNK: 'generation:chunk',
  GENERATION_SECTION_DONE: 'generation:sectionDone',
  GENERATION_COMPLETED: 'generation:completed',
  GENERATION_ERROR: 'generation:error',
  ASSISTANT_CHUNK: 'assistant:chunk',
  ASSISTANT_DONE: 'assistant:done',
  PPT_SLIDE_PROGRESS: 'ppt:slideProgress',
  MODEL_STATUS_CHANGED: 'model:statusChanged'
} as const

export type IpcEventName = (typeof IPC_EVENTS)[keyof typeof IPC_EVENTS]
