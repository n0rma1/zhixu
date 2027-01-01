export type WorkLine = '产品' | '售前' | '交付实施'
export type TemplateGroup = WorkLine | '通用能力'
export type DeliverableMode = 'doc' | 'table' | 'proto' | 'ppt' | 'gantt'
export type DeliverableStatus = 'draft' | 'reviewing' | 'confirmed' | 'archived'
export type KnowledgeTier = 'personal' | 'product' | 'project'
export type KnowledgeCardType =
  | '业务规则'
  | '关键决策'
  | '功能能力'
  | '接口与数据'
  | '案例经验'
  | '术语与口径'
  | '待确认项'
  | '项目状态'
export type KnowledgeCardStatus =
  | 'pending_review'
  | 'active'
  | 'archived'
  | 'rejected'
  | 'source_removed'
export type WatchMode = 'realtime' | 'scheduled' | 'manual'
export type ProviderType = 'ccr' | 'codex' | 'openai' | 'anthropic' | 'gemini' | 'ollama'
export type TaskRouteType = 'extract' | 'draft' | 'code' | 'qa' | 'template' | 'embedding'
export type PlanPriority = 'P0 紧急' | 'P1 高' | 'P2 中' | 'P3 低'
export type PlanStatus = '未开始' | '进行中' | '有风险' | '已阻塞' | '已完成'
export type TodoSourceType = 'meeting' | 'qa' | 'conflict' | 'plan' | 'manual'
export const CONFLICT_MODES = ['replace', 'keep_old', 'merge', 'coexist', 'todo'] as const
export type ConflictMode = (typeof CONFLICT_MODES)[number]
export type ConflictStatus = 'open' | `resolved_${ConflictMode}`
export type PptThemeId = 'navy' | 'indigo' | 'minimal'
export type PptSlideLayout = 'cover' | 'kpi' | 'arch' | 'timeline' | 'cards'
export type ExportFormat = 'docx' | 'xlsx' | 'pdf' | 'md' | 'txt' | 'pptx' | 'html' | 'svg'

export interface Product {
  id: string
  name: string
  currentVersion: string
  description: string
  createdAt: string
  updatedAt: string
}

export interface ProjectProfile {
  client: string
  sponsor: string
  scope: string
  status: string
  risks: string
  updatedAt?: string
}

export interface Project {
  id: string
  name: string
  line: WorkLine
  productId: string | null
  productName?: string
  color: string
  stageIdx: number
  stages: string[]
  description: string
  profile: ProjectProfile
  isArchived: boolean
  createdAt: string
  updatedAt: string
}

export interface SourceStats {
  pptx?: number
  docx: number
  xlsx: number
  pdf: number
  md: number
  txt: number
  code: number
  total?: number
  cardsCount?: number
}

export interface DataSource {
  mixed?: boolean
  archiveOwners?: string[]
  id: string
  name: string
  rootPath: string
  tier: KnowledgeTier
  productId: string | null
  projectId: string | null
  recursive: boolean
  includeExts: string[]
  excludeRules: string
  skipArchived?: boolean
  watchMode: WatchMode
  autoApproveThreshold: number | null
  status: string
  stats: SourceStats
  lastSyncAt: string | null
  createdAt: string
  updatedAt: string
}

export type FileDocRole = 'key' | 'reference' | 'noise'

export interface ProjectReference {
  projectId: string | null
  name: string
}

export interface ExtractionReport {
  usedLlmFiles: number
  skippedLowSignal: number
  providerName?: string
  lastLlmError?: string
  processedFiles: number
  createdCards: number
  detectedConflicts: number
  duplicateCards: number
  skippedProjectFiles: number
  decisions: { kind: 'duplicate' | 'conflict'; file: string; title: string; reason: string }[]
}

export interface CatalogedFile {
  referenced?: boolean
  owner?: string
  projectReference?: ProjectReference
  id: string
  sourceId: string
  relPath: string
  absPath: string
  ext: string
  fileSize: number
  mtimeMs: number
  parseStatus: string
  isRemoved: boolean
  docRole: FileDocRole
  /** True once the user manually demoted / dismissed / restored the row; scans and AI must keep this role. */
  docRoleLocked?: boolean
  importanceScore: number
  docReason: string
  curated: boolean
  cardCount: number
  /** Active-only subset of cardCount, shown before archiving cards on a manual dismissal. */
  activeCardCount?: number
  docCategory?: string
  docCategoryMethod?: 'rule' | 'ai' | 'manual'
  sourceName?: string
  projectId?: string | null
}

/** Result of the manual doc-role correction IPC (demote / dismiss / restore). */
export interface DocRoleUpdateResult {
  updated: number
  archivedCards: number
}

export interface DocCategoryProposal {
  id: string
  relPath: string
  ext: string
  oldCategory: string
  oldMethod: 'rule' | 'ai' | 'manual' | ''
  newCategory: string
  reason: string
}

export interface PreviewSheetMerge {
  top: number
  left: number
  bottom: number
  right: number
}

export interface PreviewSheetData {
  name: string
  rows: string[][]
  totalRows: number
  totalCols: number
  truncatedRows: boolean
  merges: PreviewSheetMerge[]
}

export interface PreviewSlideData {
  hidden?: boolean
  charts?: string[]
  ocr?: string[]
  index: number
  title: string
  paragraphs: string[]
  tables: string[][][]
  notes: string
}

export type DocumentRichPreview =
  | { kind: 'docx'; binaryBase64: string; fallbackHtml?: string }
  | { kind: 'pdf'; binaryBase64: string }
  | { kind: 'spreadsheet'; sheets: PreviewSheetData[] }
  | { kind: 'markdown'; text: string }
  | { kind: 'pptx'; slides: PreviewSlideData[] }
  | { kind: 'html'; html: string }
  | { kind: 'code'; text: string; language: string }
  | { kind: 'fallback'; reason: string }

export interface DocumentPreviewPayload {
  file: CatalogedFile
  chunks: Array<{
    id: string
    chunkIndex: number
    originAnchor: string
    content: string
  }>
  fullText: string
  totalChars: number
  richPreview?: DocumentRichPreview
}

export interface PreviewScanResult {
  rootPath: string
  totalFiles: number
  stats: SourceStats
  estimatedSeconds: number
  samplePaths: string[]
  skippedLargeFiles: number
  skippedArchiveDirs?: string[]
  skippedArchiveCount?: number
}

export interface KnowledgeCard {
  projectReference?: ProjectReference
  id: string
  tier: KnowledgeTier
  productId: string | null
  projectId: string | null
  rawFileId: string | null
  cardType: KnowledgeCardType
  status: KnowledgeCardStatus
  title: string
  content: string
  originLabel: string
  originAnchor: string
  versionLabel: string
  confidence: number
  applicableCondition: string | null
  supersededBy: string | null
  promotedFromCardId: string | null
  usedCount: number
  createdAt: string
  updatedAt: string
}

export interface ConflictMergeDraft {
  title: string
  content: string
  revision: string
}

export interface ConflictRecord {
  id: string
  tier: KnowledgeTier
  projectId: string | null
  productId: string | null
  businessObject: string
  oldCardId: string
  newCardId: string
  oldCard?: KnowledgeCard
  newCard?: KnowledgeCard
  aiAdvice: string
  status: ConflictStatus
  resolutionNote: string | null
  createdAt: string
  resolvedAt: string | null
}

export interface PromoteEntityMatch {
  original: string
  suggested: string
  type: 'client' | 'person' | 'phone_email' | 'amount' | 'url_ip' | 'custom'
}

export interface PersonalKnowledgeDraft {
  categoryPath?: string
  categoryEdited?: boolean
  sourceCardId: string
  sourceUpdatedAt: string
  title: string
  content: string
}

export interface PromotePreview {
  sourceCard: KnowledgeCard
  entities: PromoteEntityMatch[]
  previewTitle: string
  previewContent: string
}

export interface TemplateSection {
  title: string
  guide: string
  req: boolean
}

export interface TemplateField {
  key: string
  label: string
  type: 'text' | 'number' | 'select' | 'date' | 'textarea'
  options?: string[]
  val?: string
  required?: boolean
}

export interface TemplateFormatConfig {
  formats: ExportFormat[]
  docxMaster?: string
  pptxMaster?: string
  toc?: boolean
  watermark?: string
  pdfOrient?: 'portrait' | 'landscape'
  excelFreeze?: boolean
  excelFilter?: boolean
  excelFormula?: boolean
}

export interface Template {
  id: string
  code: string
  name: string
  groupLine: TemplateGroup
  mode: DeliverableMode
  isBuiltin: boolean
  currentVersionId: string
  versionNum: number
  description: string
  sections: TemplateSection[]
  fields: TemplateField[]
  rulesText: string
  sampleText: string
  formatConfig: TemplateFormatConfig
  checks: string[]
  masterFilePath: string | null
  createdAt: string
  updatedAt: string
}

export interface EstimateRow {
  name: string
  kind: string
  pm: number
  dev: number
  qa: number
  price: number
  note: string
}

export interface PptSlide {
  title: string
  layout: PptSlideLayout
  sub: string
  bullets: string[]
  note: string
}

export interface DocSection {
  title: string
  body: string
}

export interface DeliverableContent {
  sections?: DocSection[]
  tableMeta?: {
    type: 'estimate' | 'generic'
    riskPct?: number
    cols?: string[]
  }
  rows?: EstimateRow[] | string[][]
  protoHtml?: string
  pptTheme?: PptThemeId
  slides?: PptSlide[]
}

export interface OpenItem {
  id: string
  text: string
  converted: boolean
  todoId?: string
}

export interface QaCheckItem {
  ok: boolean
  text: string
  severity?: 'info' | 'warn' | 'error'
}

export interface QaResult {
  score: number
  items: QaCheckItem[]
  checkedAt?: string
}

export interface CitationSnapshot {
  index: number
  cardId: string
  tier: KnowledgeTier
  title: string
  content: string
  origin: string
  version: string
}

export interface DeliverableVersion {
  id: string
  deliverableId: string
  versionNum: number
  content: DeliverableContent
  citationSnapshot: CitationSnapshot[]
  diffSummary: string
  createdAt: string
}

export interface Deliverable {
  id: string
  projectId: string
  templateId: string
  templateVersionId: string
  title: string
  mode: DeliverableMode
  status: DeliverableStatus
  currentVersionNum: number
  modelUsed: string
  inputs: Record<string, string>
  content: DeliverableContent
  openItems: OpenItem[]
  qaResult: QaResult
  citations: CitationSnapshot[]
  upstreamIds: string[]
  createdAt: string
  updatedAt: string
}

export interface PlanTask {
  id: string
  projectId: string
  deliverableId: string | null
  name: string
  priority: PlanPriority
  status: PlanStatus
  role: string
  startDate: string
  endDate: string
  pct: number
  isMilestone: boolean
  note: string
  sortOrder: number
  createdAt: string
  updatedAt: string
}

export interface PlanTaskDraft {
  name: string
  priority: PlanPriority
  status: PlanStatus
  role: string
  startDate: string
  endDate: string
  pct: number
  isMilestone: boolean
  note: string
}

export interface PlanExtractionPreview {
  file: { id: string; relPath: string }
  sheetName: string
  suggestedProjectId: string | null
  tasks: PlanTaskDraft[]
  warnings: string[]
}

export interface TodoItem {
  id: string
  projectId: string | null
  title: string
  dueDate: string | null
  sourceType: TodoSourceType
  refType: 'deliverable' | 'conflict' | 'plan_task' | null
  refId: string | null
  done: boolean
  doneAt: string | null
  createdAt: string
  updatedAt: string
}

export interface ModelProviderConfig {
  endpoint?: string
  binPath?: string
  args?: string
  model?: string
  timeoutMs?: number
  maxConcurrency?: number
  strictLocalOnly?: boolean
  desc?: string
}

export interface ModelProvider {
  id: string
  name: string
  type: ProviderType
  config: ModelProviderConfig
  detectedBinPath?: string
  hasApiKey: boolean
  isDefault: boolean
  maskEnabled: boolean
  status: string
  createdAt: string
  updatedAt: string
}

export interface TaskRoute {
  taskType: TaskRouteType
  providerId: string
  modelOverride: string | null
  updatedAt: string
}

export interface AssistantCitation {
  cardId: string
  tier: KnowledgeTier
  title: string
  origin: string
  version: string
  excerpt: string
}

export interface AssistantSession {
  id: string
  title: string
  mode: 'qa' | 'debug'
  scope: 'project' | 'product' | 'personal' | 'all'
  contextPage: string | null
  contextKbTab: string | null
  contextProjectId: string | null
  contextDeliverableId: string | null
  contextFocusDoc: { rawFileId: string; title: string; category: string } | null
  messageCount: number
  createdAt: string
  updatedAt: string
}

export interface AssistantMessage {
  id: string
  sessionId: string
  mode: 'qa' | 'debug'
  scope: 'project' | 'product' | 'personal' | 'all'
  projectId: string | null
  role: 'user' | 'assistant'
  content: string
  citations: AssistantCitation[]
  createdAt: string
}

export interface BackgroundJob {
  id: string
  jobType: 'folder_scan' | 'card_extract' | 'doc_generate' | 'ppt_compile' | 'export'
  status: 'queued' | 'running' | 'paused' | 'completed' | 'failed' | 'cancelled'
  progressCurrent: number
  progressTotal: number
  payload: Record<string, unknown>
  errorMsg: string | null
  createdAt: string
  updatedAt: string
}

export interface DesensitizeSettings {
  enabledForCloud: boolean
  entities: {
    client: boolean
    person: boolean
    phoneEmail: boolean
    amount: boolean
    urlIp: boolean
  }
  customDict: string
}

export interface PptSkillConfig {
  enabled: boolean
  name: string
  version: string
  ratio: '16:9' | '4:3'
  theme: PptThemeId
  masterPptx: string
  pipeline: string
}

export interface AppSettings {
  dataDir: string
  pdfFont: string
  autoBackup: boolean
  desensitize: DesensitizeSettings
  pptSkill: PptSkillConfig
}

export interface PersonalProfile {
  personalCardCount: number
  deliverableTypeCount: number
  totalDeliverables: number
  domains: string[]
  benchmarks: Array<{
    workType: string
    effortRange: string
    riskRange: string
  }>
}

export interface PlaybookNode {
  id: string
  name: string
  mode: DeliverableMode
}

export interface GlobalSearchResult {
  projects: Project[]
  deliverables: Deliverable[]
  cards: KnowledgeCard[]
  templates: Template[]
}

export interface UserActionRecord {
  ts: string
  action: string
}

export interface PromptSuggestion {
  label: string
  prompt: string
  intent: 'qa' | 'draft' | 'debug' | 'habit'
  reason: string
}

export interface PromptSuggestionResponse {
  suggestions: PromptSuggestion[]
  source: 'llm' | 'context'
  contextLabel: string
}

export type CanvasKind = 'draft' | 'analysis' | 'compare' | 'review' | 'ppt'

export type CanvasBlock =
  | {
      type: 'metrics'
      title?: string
      items: Array<{
        label: string
        value: string
        tone?: 'brand' | 'green' | 'amber' | 'red' | 'neutral'
        sub?: string
      }>
    }
  | {
      type: 'summary'
      title: string
      body: string
      tone?: 'blue' | 'green' | 'amber' | 'neutral'
      bullets?: string[]
    }
  | {
      type: 'clarify'
      title: string
      questions: Array<{
        id: string
        question: string
        options: string[]
        selectedIndex: number
        reason?: string
      }>
    }
  | {
      type: 'outline'
      title: string
      templateId: string
      deliverableTitle: string
      sections: Array<{
        title: string
        guide: string
        checked: boolean
      }>
    }
  | {
      type: 'comparison'
      title: string
      columns: string[]
      rows: string[][]
      recommendation?: string
    }
  | {
      type: 'actionList'
      title: string
      items: Array<{
        id: string
        title: string
        detail: string
        badge?: string
        tone?: 'amber' | 'red' | 'blue' | 'green'
        actionKind: 'confirmCard' | 'toTodo' | 'openStudio' | 'curateSource'
        targetId?: string
        dueDate?: string
      }>
    }
  | {
      type: 'evidence'
      title: string
      cards: Array<{
        cardId: string
        tier: KnowledgeTier
        cardType: string
        title: string
        snippet: string
        origin: string
      }>
    }

export interface DynamicCanvasSpec {
  id: string
  canvasKind: CanvasKind
  title: string
  subtitle: string
  intentSummary: string
  source: 'llm' | 'context'
  projectId: string | null
  templateId: string | null
  prompt: string
  layout: 'two-column' | 'single-column'
  primaryBlocks: CanvasBlock[]
  secondaryBlocks: CanvasBlock[]
  primaryAction?: {
    kind: 'generateDeliverable' | 'convertPpt' | 'saveAnalysisCard' | 'createTodos'
    label: string
  }
}

export interface BootstrapPayload {
  library: import('../knowledge-library').Library
  platform: 'darwin' | 'win32' | 'linux'
  appVersion: string
  settings: AppSettings
  products: Product[]
  projects: Project[]
  sources: DataSource[]
  cards: KnowledgeCard[]
  queue: KnowledgeCard[]
  conflicts: ConflictRecord[]
  templates: Template[]
  deliverables: Deliverable[]
  planTasks: PlanTask[]
  todos: TodoItem[]
  providers: ModelProvider[]
  taskRoutes: TaskRoute[]
  assistantSessions: AssistantSession[]
  assistantMessages: AssistantMessage[]
  personalProfile: PersonalProfile
}
