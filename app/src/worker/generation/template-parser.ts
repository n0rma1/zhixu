import fs from 'fs'
import path from 'path'
import type {
  DeliverableMode,
  TemplateField,
  TemplateFormatConfig,
  TemplateGroup,
  TemplateSection
} from '../../shared/types/domain'
import type { Repositories } from '../db/seed'
import { parseLocalFile } from '../ingestion/parsers'
import type { ModelGateway } from '../models/gateway'

export interface ParsedTemplateDraft {
  name: string
  groupLine: TemplateGroup
  mode: DeliverableMode
  description: string
  sections: TemplateSection[]
  fields: TemplateField[]
  rulesText: string
  sampleText: string
  formatConfig: TemplateFormatConfig
  checks: string[]
  masterFilePath: string | null
}

function maskSampleText(raw: string, customDict: string): string {
  let out = raw
  const lines = (customDict || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
  for (const line of lines) {
    const idx = line.indexOf('=>')
    if (idx > 0) {
      const orig = line.slice(0, idx).trim()
      const rep = line.slice(idx + 2).trim()
      if (orig && rep) out = out.split(orig).join(rep)
    }
  }
  out = out.replace(/\b1[3-9]\d{9}\b/g, '138****0000')
  out = out.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, 'contact@example.com')
  out = out.replace(/[\u4e00-\u9fa5]{1,2}(?:总监|经理|主管|总裁)/g, '业务负责人')
  return out
}

export async function parseSampleToTemplateDraft(
  repos: Repositories,
  gateway: ModelGateway | null,
  dataDir: string,
  input: {
    filePath?: string
    fileName?: string
    rawText?: string
    parseMode?: 'exact' | 'induce'
    bindMaster?: boolean
    autoMask?: boolean
  }
): Promise<ParsedTemplateDraft> {
  let fileName = input.fileName || ''
  let text = (input.rawText || '').trim()
  let masterFilePath: string | null = null

  if (input.filePath && fs.existsSync(input.filePath)) {
    fileName = fileName || path.basename(input.filePath)
    const parsed = await parseLocalFile(input.filePath, fileName)
    if (!text) text = parsed.fullText

    const ext = path.extname(input.filePath).toLowerCase()
    if (input.bindMaster && (ext === '.docx' || ext === '.pptx' || ext === '.xlsx')) {
      const tplDir = path.join(dataDir, 'templates')
      fs.mkdirSync(tplDir, { recursive: true })
      const destName = `master_${Date.now().toString(36)}_${path.basename(input.filePath)}`
      fs.copyFileSync(input.filePath, path.join(tplDir, destName))
      masterFilePath = destName
    }
  }

  const settings = repos.settings.getSettings()
  const safeText = input.autoMask !== false ? maskSampleText(text, settings.desensitize.customDict) : text

  const lower = `${fileName} ${safeText}`.toLowerCase()
  const isTable =
    /\.xlsx|\.xls|\.csv/.test(lower) ||
    (safeText.includes('|') && (safeText.split('\n')[0]?.split('|').length ?? 0) >= 4)
  const isPpt = /蓝图|培训|课件|汇报|ppt|幻灯片/.test(lower)
  const mode: DeliverableMode = isTable ? 'table' : isPpt ? 'ppt' : 'doc'
  const groupLine: TemplateGroup = /售前|招标|报价|工作量/.test(lower)
    ? '售前'
    : /培训|prd|产品/.test(lower)
      ? '产品'
      : '交付实施'

  let sections: TemplateSection[] = []
  if (isTable) {
    const firstLine = safeText.split('\n').find((l) => l.trim().length > 0) || ''
    const cols = firstLine
      .replace(/^表头:\s*/, '')
      .split(/[|,\t]/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 10)
    sections = (cols.length >= 3 ? cols : ['编号', '模块', '功能描述', '匹配结论', '备注']).map((c) => ({
      title: c,
      guide: `按样例「${c}」列口径填写`,
      req: true
    }))
  } else {
    const headings = safeText
      .split('\n')
      .filter((l) => /^#{1,3}\s+/.test(l.trim()) || /^[一二三四五六七八九十]+[、.．]\s*/.test(l.trim()))
      .map((l) => l.trim().replace(/^#+\s*/, ''))
      .slice(0, 12)
    sections = (
      headings.length >= 2
        ? headings
        : ['背景与目标', '总体架构与方案', '核心业务规则', '实施路线与里程碑', '风险与待确认']
    ).map((h) => ({
      title: h,
      guide: `参照导入样例的「${h}」结构与颗粒度编写`,
      req: true
    }))
  }

  // Optional LLM refinement if gateway is reachable (non-blocking fallback)
  let llmRules = ''
  if (gateway && safeText.length > 40) {
    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 5000)
      const res = await gateway.completeText({
        taskType: 'template',
        signal: controller.signal,
        messages: [
          {
            role: 'system',
            content: '根据样例文本用一句简短中文总结写作规范和编号风格，不超过80字。'
          },
          { role: 'user', content: safeText.slice(0, 1500) }
        ]
      })
      clearTimeout(timer)
      if (res.text.trim().length > 10) llmRules = res.text.trim().slice(0, 160)
    } catch {
      // Offline/fallback silently uses deterministic rules
    }
  }

  const cleanBase = fileName ? fileName.replace(/\.[^.]+$/, '') : '样例解析新模板'
  const fields: TemplateField[] =
    mode === 'ppt'
      ? [
          { key: 'audience', label: '汇报/培训对象', type: 'text', val: '业务与项目团队' },
          {
            key: 'theme',
            label: 'ppt-master 视觉主题',
            type: 'select',
            options: ['商务深蓝 (Navy)', '科技靛蓝 (Indigo)', '极简咨询白 (Minimal)'],
            val: '商务深蓝 (Navy)'
          }
        ]
      : [
          { key: 'owner', label: '编写负责人', type: 'text', val: '产品/交付顾问' },
          { key: 'version', label: '文档版本号', type: 'text', val: 'V1.0' }
        ]

  const formatConfig: TemplateFormatConfig = {
    formats:
      mode === 'table'
        ? ['xlsx', 'pdf', 'docx', 'md', 'txt']
        : mode === 'ppt'
          ? ['pptx', 'pdf', 'docx', 'md', 'txt']
          : ['docx', 'pdf', 'md', 'txt'],
    docxMaster: input.bindMaster && fileName ? fileName : '默认排版配置',
    toc: mode !== 'table',
    watermark: '',
    pdfOrient: mode === 'doc' ? 'portrait' : 'landscape',
    excelFreeze: mode === 'table'
  }

  return {
    name: `${cleanBase} · AI模板`,
    groupLine,
    mode,
    description: `由 AI 从导入样例「${fileName || '粘贴内容'}」自动解析生成的六要素配置模板`,
    sections,
    fields,
    rulesText:
      llmRules ||
      `严格遵循导入样例的章节/列顺序与编号风格；自动剔除客户敏感实体；无依据数据标注【待确认】。${
        mode === 'ppt' ? '调用 ppt-master Skill 输出 16:9 原生可编辑 .pptx。' : ''
      }`,
    sampleText: safeText.slice(0, 220).replace(/\s+/g, ' '),
    formatConfig,
    checks: [
      '100% 覆盖样例解析出的必填结构项',
      '所有结论标注三层知识出处',
      '敏感实体已脱敏核验'
    ],
    masterFilePath
  }
}
