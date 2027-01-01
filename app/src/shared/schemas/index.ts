import { DEFAULT_EXCLUDE_RULES } from '../source-exclusions'
import { z } from 'zod'
import { CONFLICT_MODES } from '../types/domain'
import { DOC_CATEGORIES } from '../doc-categories'

export const MergeContentSchema = z.object({
  title: z.string().trim().min(1, '请填写整合标题'),
  content: z.string().trim().min(1, '请填写整合内容')
})

export const ConflictResolutionSchema = z.object({
  id: z.string().min(1),
  mode: z.enum(CONFLICT_MODES),
  note: z.string().optional(),
  draft: MergeContentSchema.extend({ revision: z.string().min(1) }).optional()
})

export const WorkLineSchema = z.enum(['产品', '售前', '交付实施'])
export const TemplateGroupSchema = z.enum(['产品', '售前', '交付实施', '通用能力'])
export const DeliverableModeSchema = z.enum(['doc', 'table', 'proto', 'ppt', 'gantt'])
export const DeliverableStatusSchema = z.enum(['draft', 'reviewing', 'confirmed', 'archived'])
export const KnowledgeTierSchema = z.enum(['personal', 'product', 'project'])
export const KnowledgeCardTypeSchema = z.enum([
  '业务规则',
  '关键决策',
  '功能能力',
  '接口与数据',
  '案例经验',
  '术语与口径',
  '待确认项',
  '项目状态'
])
export const WatchModeSchema = z.enum(['realtime', 'scheduled', 'manual'])
export const ProviderTypeSchema = z.enum(['ccr', 'codex', 'openai', 'anthropic', 'gemini', 'ollama'])
export const TaskRouteTypeSchema = z.enum(['extract', 'draft', 'code', 'qa', 'template', 'embedding'])
export const PlanPrioritySchema = z.enum(['P0 紧急', 'P1 高', 'P2 中', 'P3 低'])
export const PlanStatusSchema = z.enum(['未开始', '进行中', '有风险', '已阻塞', '已完成'])
export const ExportFormatSchema = z.enum(['docx', 'xlsx', 'pdf', 'md', 'txt', 'pptx', 'html', 'svg'])

export const ProjectCreateSchema = z.object({
  name: z.string().min(1, '项目名称不能为空').max(120),
  line: WorkLineSchema,
  productId: z.string().nullable().optional(),
  color: z.string().default('#4361ee'),
  description: z.string().default('')
})

export const SourceCreateSchema = z.object({
  name: z.string().min(1).max(120),
  rootPath: z.string().min(1),
  tier: KnowledgeTierSchema,
  productId: z.string().nullable().optional(),
  projectId: z.string().nullable().optional(),
  recursive: z.boolean().default(true),
  includeExts: z
    .array(z.string())
    .default(['docx', 'xlsx', 'xls', 'csv', 'pdf', 'md', 'txt', 'code', 'pptx', 'ppt']),
  excludeRules: z
    .string()
    .default(DEFAULT_EXCLUDE_RULES),
  skipArchived: z.boolean().default(true),
  watchMode: WatchModeSchema.default('realtime'),
  autoApproveThreshold: z.number().int().min(50).max(100).nullable().optional()
})

export const DomainAliasesSchema = z.array(z.string().trim().min(1).max(32)).max(8).optional().catch([])

export const ExtractedCardItemSchema = z.object({
  domainAliases: DomainAliasesSchema,
  categoryPath: z.string().trim().nullish().catch(null),
  cardType: KnowledgeCardTypeSchema,
  title: z.string().min(2).max(140),
  content: z.string().min(5).max(2000),
  originAnchor: z.string().default(''),
  applicableCondition: z.string().trim().nullish(),
  confidence: z.number().int().min(0).max(100).default(88)
})

export const ExtractedCardsSchema = z.array(ExtractedCardItemSchema).max(5)

export const ConflictJudgmentSchema = z.object({
  conflict: z.boolean(),
  businessObject: z.string().default('业务规则'),
  advice: z.string().default('')
})

export const TemplateSectionSchema = z.object({
  title: z.string().min(1).max(120),
  guide: z.string().default(''),
  req: z.boolean().default(true)
})

export const TemplateFieldSchema = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  type: z.enum(['text', 'number', 'select', 'date', 'textarea']).default('text'),
  options: z.array(z.string()).optional(),
  val: z.string().optional(),
  required: z.boolean().optional()
})

export const TemplateSaveSchema = z.object({
  id: z.string().optional(),
  code: z.string().optional(),
  name: z.string().min(1).max(120),
  groupLine: TemplateGroupSchema,
  mode: DeliverableModeSchema,
  description: z.string().default(''),
  sections: z.array(TemplateSectionSchema).min(1),
  fields: z.array(TemplateFieldSchema).default([]),
  rulesText: z.string().default(''),
  sampleText: z.string().default(''),
  formatConfig: z.object({
    formats: z.array(ExportFormatSchema).min(1),
    docxMaster: z.string().optional(),
    pptxMaster: z.string().optional(),
    toc: z.boolean().optional(),
    watermark: z.string().optional(),
    pdfOrient: z.enum(['portrait', 'landscape']).optional(),
    excelFreeze: z.boolean().optional(),
    excelFilter: z.boolean().optional(),
    excelFormula: z.boolean().optional()
  }),
  checks: z.array(z.string()).default([]),
  masterFilePath: z.string().nullable().optional(),
  changeLog: z.string().default('')
})

export const PlanTaskUpsertSchema = z.object({
  id: z.string().optional(),
  projectId: z.string().min(1),
  deliverableId: z.string().nullable().optional(),
  name: z.string().min(1).max(160),
  priority: PlanPrioritySchema.default('P1 高'),
  status: PlanStatusSchema.default('未开始'),
  role: z.string().default('产品/交付顾问'),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  pct: z.number().int().min(0).max(100).default(0),
  isMilestone: z.boolean().default(false),
  note: z.string().default(''),
  sortOrder: z.number().int().optional()
})

export const TodoCreateSchema = z.object({
  projectId: z.string().nullable().optional(),
  title: z.string().min(1).max(240),
  dueDate: z.string().nullable().optional(),
  sourceType: z.enum(['meeting', 'qa', 'conflict', 'plan', 'manual']).default('manual'),
  refType: z.enum(['deliverable', 'conflict', 'plan_task']).nullable().optional(),
  refId: z.string().nullable().optional()
})

// Raw model output for key-document role classification. Dates/values are
// normalized by the caller; only the category is strictly constrained here.
export const DocCategoryBatchSchema = z.object({
  items: z.array(
    z.object({
      index: z.number().int().min(0),
      category: z.enum(DOC_CATEGORIES),
      reason: z.string().max(120).default('')
    })
  )
})

// Raw model output for plan-task extraction from spreadsheets / md docs. The
// worker normalizes dates and maps priority/status onto the enum values.
export const ExtractedPlanTaskSchema = z.object({
  name: z.string().min(1).max(200),
  startDate: z.string().nullish().catch(null),
  endDate: z.string().nullish().catch(null),
  role: z.string().default(''),
  priority: z.string().default(''),
  status: z.string().default(''),
  pct: z.number().int().min(0).max(100).catch(0),
  isMilestone: z.boolean().default(false),
  note: z.string().default('')
})

export const ProviderUpsertSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(1).max(120),
  type: ProviderTypeSchema,
  config: z.record(z.unknown()),
  apiKey: z.string().optional(),
  isDefault: z.boolean().optional(),
  maskEnabled: z.boolean().optional()
})

export const GenerationStartSchema = z.object({
  projectId: z.string().min(1),
  templateId: z.string().min(1),
  title: z.string().min(1).max(200),
  requirement: z.string().min(1).max(20000),
  inputs: z.record(z.string()).default({}),
  upstreamIds: z.array(z.string()).default([]),
  refCardIds: z.array(z.string()).default([]),
  clarifyAnswers: z.array(z.string()).default([]),
  sections: z.array(TemplateSectionSchema).min(1)
})
