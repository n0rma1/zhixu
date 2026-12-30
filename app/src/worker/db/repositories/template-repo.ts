import type Database from 'better-sqlite3'
import type {
  DeliverableMode,
  Template,
  TemplateField,
  TemplateFormatConfig,
  TemplateGroup,
  TemplateSection
} from '../../../shared/types/domain'
import { genId, nowIso, safeJsonParse } from '../utils'

export interface HabitSuggestion {
  templateId: string
  templateName: string
  feedbackCount: number
  hotSections: string[]
  suggestedRuleAddition: string
  suggestedCheckAddition: string
}

export class TemplateRepository {
  constructor(private db: Database.Database) {}

  listTemplates(groupLine?: TemplateGroup | 'all'): Template[] {
    const sql =
      groupLine && groupLine !== 'all'
        ? `SELECT t.*, tv.version_num, tv.sections_json, tv.fields_json, tv.rules_text,
                  tv.sample_text, tv.format_config_json, tv.checks_json, tv.master_file_path
           FROM templates t
           INNER JOIN template_versions tv ON tv.id = t.current_version_id
           WHERE t.group_line = ?
           ORDER BY t.is_builtin ASC, t.updated_at DESC`
        : `SELECT t.*, tv.version_num, tv.sections_json, tv.fields_json, tv.rules_text,
                  tv.sample_text, tv.format_config_json, tv.checks_json, tv.master_file_path
           FROM templates t
           INNER JOIN template_versions tv ON tv.id = t.current_version_id
           ORDER BY t.is_builtin ASC, t.updated_at DESC`

    const rows = (
      groupLine && groupLine !== 'all' ? this.db.prepare(sql).all(groupLine) : this.db.prepare(sql).all()
    ) as Array<Record<string, unknown>>
    return rows.map((r) => this.mapTemplate(r))
  }

  getTemplate(idOrCode: string): Template | null {
    const row = this.db
      .prepare(
        `SELECT t.*, tv.version_num, tv.sections_json, tv.fields_json, tv.rules_text,
                tv.sample_text, tv.format_config_json, tv.checks_json, tv.master_file_path
         FROM templates t
         INNER JOIN template_versions tv ON tv.id = t.current_version_id
         WHERE t.id = ? OR t.code = ?
         LIMIT 1`
      )
      .get(idOrCode, idOrCode) as Record<string, unknown> | undefined
    return row ? this.mapTemplate(row) : null
  }

  saveVersion(input: {
    id?: string
    code?: string
    name: string
    groupLine: TemplateGroup
    mode: DeliverableMode
    isBuiltin?: boolean
    description?: string
    sections: TemplateSection[]
    fields: TemplateField[]
    rulesText: string
    sampleText: string
    formatConfig: TemplateFormatConfig
    checks: string[]
    masterFilePath?: string | null
    changeLog?: string
  }): Template {
    const ts = nowIso()
    const existing = input.id ? this.getTemplate(input.id) : input.code ? this.getTemplate(input.code) : null
    const templateId = existing?.id || input.id || genId('tpl')
    const code = existing?.code || input.code || `custom_${Date.now().toString(36)}`
    const nextVer = existing ? existing.versionNum + 1 : 1
    const versionId = genId('tplv')

    const tx = this.db.transaction(() => {
      if (!existing) {
        this.db
          .prepare(
            `INSERT INTO templates
             (id, code, name, group_line, mode, is_builtin, current_version_id, description, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`
          )
          .run(
            templateId,
            code,
            input.name,
            input.groupLine,
            input.mode,
            input.isBuiltin ? 1 : 0,
            input.description ?? '',
            ts,
            ts
          )
      }

      this.db
        .prepare(
          `INSERT INTO template_versions
           (id, template_id, version_num, sections_json, fields_json, rules_text, sample_text,
            format_config_json, checks_json, master_file_path, change_log, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          versionId,
          templateId,
          nextVer,
          JSON.stringify(input.sections),
          JSON.stringify(input.fields),
          input.rulesText,
          input.sampleText,
          JSON.stringify(input.formatConfig),
          JSON.stringify(input.checks),
          input.masterFilePath ?? existing?.masterFilePath ?? null,
          input.changeLog || (existing ? `升级至 V${nextVer}` : '初始版本'),
          ts
        )

      this.db
        .prepare(
          `UPDATE templates
           SET name = ?, group_line = ?, mode = ?, current_version_id = ?, description = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(
          input.name,
          input.groupLine,
          input.mode,
          versionId,
          input.description ?? existing?.description ?? '',
          ts,
          templateId
        )
    })
    tx()
    return this.getTemplate(templateId)!
  }

  deleteTemplate(id: string): void {
    const tpl = this.getTemplate(id)
    if (!tpl) return
    if (tpl.isBuiltin) throw new Error('内置基线模板不可删除，可修改为新版本或另存自定义模板')
    const used = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM deliverables WHERE template_id = ?')
      .get(id) as { cnt: number }
    if (used.cnt > 0) {
      throw new Error(`该模板已被 ${used.cnt} 份交付物引用，无法直接删除`)
    }
    this.db.prepare('DELETE FROM templates WHERE id = ?').run(id)
  }

  recordEditFeedback(input: {
    templateId: string
    deliverableId: string
    sectionTitle: string
    originalText: string
    editedText: string
    editRatio: number
  }): void {
    if (input.editRatio < 0.2) return
    this.db
      .prepare(
        `INSERT INTO template_edit_feedback
         (id, template_id, deliverable_id, section_title, original_text, edited_text, edit_ratio, analyzed, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`
      )
      .run(
        genId('fb'),
        input.templateId,
        input.deliverableId,
        input.sectionTitle,
        input.originalText,
        input.editedText,
        input.editRatio,
        nowIso()
      )
  }

  getHabitSuggestions(): HabitSuggestion[] {
    const rows = this.db
      .prepare(
        `SELECT f.template_id, t.name AS template_name, f.section_title, COUNT(*) AS cnt
         FROM template_edit_feedback f
         INNER JOIN templates t ON t.id = f.template_id
         WHERE f.analyzed = 0
         GROUP BY f.template_id, f.section_title
         ORDER BY cnt DESC`
      )
      .all() as Array<{ template_id: string; template_name: string; section_title: string; cnt: number }>

    const byTpl = new Map<string, { name: string; count: number; sections: string[] }>()
    for (const r of rows) {
      const cur = byTpl.get(r.template_id) || { name: r.template_name, count: 0, sections: [] }
      cur.count += Number(r.cnt)
      if (!cur.sections.includes(r.section_title)) cur.sections.push(r.section_title)
      byTpl.set(r.template_id, cur)
    }

    const suggestions: HabitSuggestion[] = []
    for (const [templateId, info] of byTpl.entries()) {
      const hot = info.sections.slice(0, 3).join('、')
      suggestions.push({
        templateId,
        templateName: info.name,
        feedbackCount: info.count,
        hotSections: info.sections.slice(0, 3),
        suggestedRuleAddition: `高频人工修订章节「${hot}」：生成时须显式补充异常边界、权限校验与回滚前置条件。`,
        suggestedCheckAddition: `核验「${info.sections[0]}」已包含异常分支与可验证验收口径`
      })
    }

    return suggestions
  }

  applyHabitSuggestion(templateId: string, ruleAddition: string, checkAddition: string): Template {
    const tpl = this.getTemplate(templateId)
    if (!tpl) throw new Error('模板不存在')
    const nextRules = tpl.rulesText.includes(ruleAddition)
      ? tpl.rulesText
      : `${tpl.rulesText}\n${ruleAddition}`.trim()
    const nextChecks = tpl.checks.includes(checkAddition)
      ? tpl.checks
      : [...tpl.checks, checkAddition]
    const updated = this.saveVersion({
      id: tpl.id,
      code: tpl.code,
      name: tpl.name,
      groupLine: tpl.groupLine,
      mode: tpl.mode,
      isBuiltin: tpl.isBuiltin,
      description: tpl.description,
      sections: tpl.sections,
      fields: tpl.fields,
      rulesText: nextRules,
      sampleText: tpl.sampleText,
      formatConfig: tpl.formatConfig,
      checks: nextChecks,
      masterFilePath: tpl.masterFilePath,
      changeLog: '采纳修改习惯优化建议'
    })
    this.db
      .prepare('UPDATE template_edit_feedback SET analyzed = 1 WHERE template_id = ?')
      .run(templateId)
    return updated
  }

  private mapTemplate(r: Record<string, unknown>): Template {
    return {
      id: String(r.id),
      code: String(r.code),
      name: String(r.name),
      groupLine: r.group_line as TemplateGroup,
      mode: r.mode as DeliverableMode,
      isBuiltin: Boolean(r.is_builtin),
      currentVersionId: String(r.current_version_id),
      versionNum: Number(r.version_num),
      description: String(r.description),
      sections: safeJsonParse<TemplateSection[]>(String(r.sections_json), []),
      fields: safeJsonParse<TemplateField[]>(String(r.fields_json), []),
      rulesText: String(r.rules_text),
      sampleText: String(r.sample_text),
      formatConfig: safeJsonParse<TemplateFormatConfig>(String(r.format_config_json), {
        formats: ['docx', 'pdf', 'md', 'txt']
      }),
      checks: safeJsonParse<string[]>(String(r.checks_json), []),
      masterFilePath: r.master_file_path ? String(r.master_file_path) : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at)
    }
  }
}
