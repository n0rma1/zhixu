import type { KnowledgeTier, PlaybookNode, TemplateGroup } from '../types/domain'

export const PLAYBOOKS: Record<TemplateGroup, PlaybookNode[]> = {
  交付实施: [
    { id: 'plan', name: '项目计划', mode: 'gantt' },
    { id: 'survey', name: '调研问卷', mode: 'table' },
    { id: 'blueprint', name: '项目蓝图(PPT)', mode: 'ppt' },
    { id: 'spec', name: '交付需求文档', mode: 'doc' },
    { id: 'design', name: '详细设计文档', mode: 'doc' },
    { id: 'test', name: '测试用例', mode: 'table' },
    { id: 'run', name: '测试执行', mode: 'table' },
    { id: 'manual', name: '操作手册', mode: 'doc' },
    { id: 'train', name: '培训文档(PPT)', mode: 'ppt' }
  ],
  售前: [
    { id: 'meeting', name: '访谈纪要', mode: 'doc' },
    { id: 'split', name: '需求拆解', mode: 'table' },
    { id: 'gap', name: '定制化分析', mode: 'table' },
    { id: 'estimate', name: '工作量评估', mode: 'table' },
    { id: 'blueprint', name: '方案蓝图(PPT)', mode: 'ppt' }
  ],
  产品: [
    { id: 'meeting', name: '需求评审纪要', mode: 'doc' },
    { id: 'prd', name: '产品需求文档', mode: 'doc' },
    { id: 'proto', name: '产品原型设计', mode: 'proto' },
    { id: 'test', name: '测试用例', mode: 'table' },
    { id: 'run', name: '测试执行', mode: 'table' },
    { id: 'manual', name: '产品操作手册', mode: 'doc' },
    { id: 'train', name: '培训文档(PPT)', mode: 'ppt' }
  ],
  通用能力: [
    { id: 'proto', name: '原型设计', mode: 'proto' },
    { id: 'blueprint', name: '汇报蓝图(PPT)', mode: 'ppt' },
    { id: 'meeting', name: '会议纪要', mode: 'doc' },
    { id: 'plan', name: '项目计划', mode: 'gantt' },
    { id: 'estimate', name: '工作量评估', mode: 'table' },
    { id: 'issue', name: '问题排查报告', mode: 'doc' }
  ]
}

export const TIER_LABELS: Record<KnowledgeTier, string> = {
  personal: '个人通用层',
  product: '产品标准层',
  project: '项目客户层'
}

export const TIER_FROM_LABEL: Record<string, KnowledgeTier> = {
  个人通用层: 'personal',
  产品标准层: 'product',
  项目客户层: 'project'
}

export const STATUS_LABELS = {
  draft: '草稿',
  reviewing: '待评审',
  confirmed: '已确认',
  archived: '已归档'
} as const

export const TODO_SOURCE_LABELS = {
  meeting: '会议纪要',
  qa: '质检项',
  conflict: '知识冲突',
  plan: '计划任务',
  manual: '手动创建'
} as const

export const DEFAULT_STAGES_BY_LINE = {
  交付实施: ['立项启动', '需求调研', '需求确认', '详细设计', '测试验证', '上线培训'],
  售前: ['线索访谈', '需求拆解', '定制分析', '工作量评估', '方案汇报'],
  产品: ['需求洞察', 'PRD 评审', '原型设计', '测试执行', '手册发布']
} as const
