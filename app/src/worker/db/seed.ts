import type Database from 'better-sqlite3'
import { DEFAULT_APP_SETTINGS, DEFAULT_PROVIDERS, DEFAULT_TASK_ROUTES } from '../../shared/constants/seed'
import { BUILTIN_TEMPLATES } from '../../shared/constants/templates'
import type { TaskRouteType } from '../../shared/types/domain'
import { DeliverableRepository } from './repositories/deliverable-repo'
import { KnowledgeRepository } from './repositories/kb-repo'
import { PlanTodoRepository } from './repositories/plan-repo'
import { ProjectRepository } from './repositories/project-repo'
import { SettingsRepository } from './repositories/settings-repo'
import { TemplateRepository } from './repositories/template-repo'

export interface Repositories {
  settings: SettingsRepository
  projects: ProjectRepository
  kb: KnowledgeRepository
  templates: TemplateRepository
  deliverables: DeliverableRepository
  plan: PlanTodoRepository
}

export function createRepositories(db: Database.Database, dataDir: string): Repositories {
  return {
    settings: new SettingsRepository(db, dataDir),
    projects: new ProjectRepository(db),
    kb: new KnowledgeRepository(db),
    templates: new TemplateRepository(db),
    deliverables: new DeliverableRepository(db),
    plan: new PlanTodoRepository(db)
  }
}

/**
 * Initializes ONLY system baseline configuration (settings, default model providers,
 * task routes, and 16 generic built-in 6-element templates).
 * Never injects prototype sample projects, documents, cards, or tasks.
 */
export function ensureBaseDefaults(repos: Repositories, dataDir: string): void {
  const existingSettings = repos.settings.getSettings()
  if (!existingSettings.dataDir) {
    repos.settings.updateSettings({
      ...DEFAULT_APP_SETTINGS,
      dataDir
    })
  } else {
    repos.settings.updateSettings({ dataDir })
  }

  if (repos.settings.listProviders().length === 0) {
    for (const p of DEFAULT_PROVIDERS) {
      repos.settings.upsertProvider({
        id: p.id,
        name: p.name,
        type: p.type,
        config: p.config,
        isDefault: p.isDefault,
        maskEnabled: p.maskEnabled,
        status: p.status
      })
    }
    for (const r of DEFAULT_TASK_ROUTES) {
      repos.settings.setTaskRoute(r.taskType as TaskRouteType, r.providerId)
    }
  }

  for (const tpl of BUILTIN_TEMPLATES) {
    if (!repos.templates.getTemplate(tpl.code)) {
      repos.templates.saveVersion({
        id: `tpl_${tpl.code}`,
        code: tpl.code,
        name: tpl.name,
        groupLine: tpl.groupLine,
        mode: tpl.mode,
        isBuiltin: true,
        description: tpl.description,
        sections: tpl.sections,
        fields: tpl.fields,
        rulesText: tpl.rulesText,
        sampleText: tpl.sampleText,
        formatConfig: tpl.formatConfig,
        checks: tpl.checks
      })
    }
  }
}

export function clearBusinessData(db: Database.Database): void {
  const tx = db.transaction(() => {
    db.exec(`
      DELETE FROM assistant_messages;
      DELETE FROM assistant_sessions;
      DELETE FROM background_jobs;
      DELETE FROM todo_items;
      DELETE FROM plan_tasks;
      DELETE FROM deliverable_relations;
      DELETE FROM deliverable_versions;
      DELETE FROM deliverables;
      DELETE FROM conflict_records;
      DELETE FROM knowledge_cards_fts;
      DELETE FROM knowledge_folders;
      DELETE FROM knowledge_cards;
      DELETE FROM file_chunks;
      DELETE FROM raw_files;
      DELETE FROM data_sources;
      DELETE FROM projects;
      DELETE FROM products;
      DELETE FROM template_edit_feedback;
    `)
  })
  tx()
}
