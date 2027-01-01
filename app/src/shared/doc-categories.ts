// Business-role categories for located key documents. Shared by the local rule
// engine (kb-repo classifyDocumentCategory) and the AI classifier so stored
// values always match what the UI pills can render.
export const DOC_CATEGORIES = [
  '蓝图方案',
  '详细设计',
  '需求规格',
  '接口与数据',
  '项目计划',
  '会议纪要',
  '测试与验收',
  '工作量评估',
  '手册与培训',
  '核心文档'
] as const

export type DocCategory = (typeof DOC_CATEGORIES)[number]

/**
 * Docs per AI classification batch, shared by the renderer (chunking) and the
 * worker (cap + prompt guard). 12 keeps single prompts short so the first
 * batch returns quickly and one slow/failed doc cannot stall a large slice.
 */
export const DOC_CLASSIFY_BATCH_SIZE = 12

export const DOC_CATEGORY_GUIDE = [
  '分类依据文档的路径、文件名与正文语义综合判断，不能只看文件名关键词命中。',
  '各业务角色定义：',
  '- 蓝图方案：总体解决方案、蓝图规划、总体架构方案、对外汇报材料。',
  '- 详细设计：详细设计、概要设计、技术设计、系统设计，含 UI/交互/设计系统规范。',
  '- 需求规格：需求文档、PRD、SRS、业务需求说明、调研问卷、差异分析。',
  '- 接口与数据：接口规范、API 文档、报文定义、字段映射、表结构、数据字典。',
  '- 项目计划：项目/迭代/版本计划、排期表、里程碑、甘特、WBS、投入明细、进度跟踪——必须真实描述任务安排与时间计划。',
  '- 会议纪要：会议纪要、访谈记录、评审决议、沟通结论。',
  '- 测试与验收：测试方案、验收报告、UAT、测试用例、缺陷记录。',
  '- 工作量评估：报价、工作量核算、人日估算、预算、合同 SOW。',
  '- 手册与培训：操作手册、用户指南、培训材料、产品介绍/分享/宣讲类演示稿。',
  '- 核心文档：内容重要但无法归入以上任何一类。',
  '常见陷阱：文件名含「计划」的产品分享/宣讲演示稿应归入手册与培训而非项目计划；设计系统规范属于详细设计；含章节排期的产品介绍不是项目计划。'
].join('\n')
