import type { Project, Template } from '../../shared/types/domain'
import type { Repositories } from '../db/seed'

export interface DetectedIntent {
  hasInput: boolean
  project: Project | null
  template: Template
  upstreamCount: number
  knowledgeCount: number
  recommendedEngine: string
}

export function detectComposerIntent(
  repos: Repositories,
  input: { text: string; projectId?: string; templateId?: string }
): DetectedIntent {
  const t = (input.text || '').trim()
  const projects = repos.projects.listProjects()
  const templates = repos.templates.listTemplates()

  let autoProj: Project | null = projects[0] || null
  if (t) {
    const matched = projects.find((p) => {
      const prefix = p.name.split(' · ')[0]
      return t.includes(prefix) || t.includes(p.name)
    })
    if (matched) autoProj = matched
  }

  let autoTplCode = 'spec'
  if (/蓝图|PPT|演示|汇报/i.test(t)) autoTplCode = 'blueprint'
  else if (/培训|课件/.test(t)) autoTplCode = 'train'
  else if (/详细设计|接口|表结构/.test(t)) autoTplCode = 'design'
  else if (/定制|差异/.test(t)) autoTplCode = 'gap'
  else if (/拆解|招标/.test(t)) autoTplCode = 'split'
  else if (/工作量|人日|报价|评估/.test(t)) autoTplCode = 'estimate'
  else if (/原型|线框|界面/.test(t)) autoTplCode = 'proto'
  else if (/测试用例/.test(t)) autoTplCode = 'test'
  else if (/测试执行|缺陷/.test(t)) autoTplCode = 'run'
  else if (/问卷|调研/.test(t)) autoTplCode = 'survey'
  else if (/纪要|会议/.test(t)) autoTplCode = 'meeting'
  else if (/手册/.test(t)) autoTplCode = 'manual'
  else if (/计划|甘特|里程碑/.test(t)) autoTplCode = 'plan'
  else if (/排查|报错|异常/.test(t)) autoTplCode = 'issue'
  else if (/PRD|产品需求/i.test(t)) autoTplCode = 'prd'

  const project =
    (input.projectId ? repos.projects.getProject(input.projectId) : null) || autoProj
  const template =
    (input.templateId ? repos.templates.getTemplate(input.templateId) : null) ||
    repos.templates.getTemplate(autoTplCode) ||
    templates[0]

  const upstreamCount = project
    ? repos.deliverables.listDeliverables({ projectId: project.id }).length
    : 0
  const knowledgeCount = project
    ? repos.kb.listCardsForScope({
        scope: 'project',
        projectId: project.id,
        productId: project.productId
      }).length
    : repos.kb.listCardsForScope({ scope: 'personal' }).length

  const defProv = repos.settings.getDefaultProvider()
  const recommendedEngine =
    template?.mode === 'ppt'
      ? `${defProv?.name || '本地 Claude Code CLI'} + ppt-master Skill`
      : defProv?.name || '本地 Claude Code CLI'

  return {
    hasInput: Boolean(t),
    project,
    template,
    upstreamCount,
    knowledgeCount,
    recommendedEngine
  }
}
