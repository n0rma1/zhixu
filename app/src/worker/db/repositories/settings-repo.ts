import type Database from 'better-sqlite3'
import { CLAUDE_CLI_DESC, CLAUDE_CLI_NAME, DEFAULT_APP_SETTINGS } from '../../../shared/constants/seed'
import type {
  AppSettings,
  ModelProvider,
  ModelProviderConfig,
  ProviderType,
  TaskRoute,
  TaskRouteType
} from '../../../shared/types/domain'
import { genId, nowIso, safeJsonParse } from '../utils'

export class SettingsRepository {
  constructor(
    private db: Database.Database,
    private dataDir: string
  ) {}

  getSettings(): AppSettings {
    const rows = this.db.prepare('SELECT key, value_json FROM app_settings').all() as Array<{
      key: string
      value_json: string
    }>
    const map = new Map(rows.map((r) => [r.key, r.value_json]))

    return {
      dataDir: safeJsonParse<string>(map.get('dataDir'), this.dataDir),
      pdfFont: safeJsonParse<string>(map.get('pdfFont'), DEFAULT_APP_SETTINGS.pdfFont),
      autoBackup: safeJsonParse<boolean>(map.get('autoBackup'), DEFAULT_APP_SETTINGS.autoBackup),
      desensitize: safeJsonParse(map.get('desensitize'), DEFAULT_APP_SETTINGS.desensitize),
      pptSkill: safeJsonParse(map.get('pptSkill'), DEFAULT_APP_SETTINGS.pptSkill)
    }
  }

  updateSettings(patch: Partial<AppSettings>): AppSettings {
    const current = this.getSettings()
    const merged: AppSettings = {
      ...current,
      ...patch,
      desensitize: patch.desensitize
        ? { ...current.desensitize, ...patch.desensitize }
        : current.desensitize,
      pptSkill: patch.pptSkill ? { ...current.pptSkill, ...patch.pptSkill } : current.pptSkill
    }
    const ts = nowIso()
    const stmt = this.db.prepare(`
      INSERT INTO app_settings (key, value_json, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
    `)
    const tx = this.db.transaction(() => {
      stmt.run('dataDir', JSON.stringify(merged.dataDir), ts)
      stmt.run('pdfFont', JSON.stringify(merged.pdfFont), ts)
      stmt.run('autoBackup', JSON.stringify(merged.autoBackup), ts)
      stmt.run('desensitize', JSON.stringify(merged.desensitize), ts)
      stmt.run('pptSkill', JSON.stringify(merged.pptSkill), ts)
    })
    tx()
    return merged
  }

  listProviders(): ModelProvider[] {
    const rows = this.db
      .prepare('SELECT * FROM model_providers ORDER BY is_default DESC, created_at ASC')
      .all() as Array<Record<string, unknown>>
    return rows.map((r) => this.mapProvider(r))
  }

  getProvider(id: string): ModelProvider | null {
    const row = this.db.prepare('SELECT * FROM model_providers WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined
    return row ? this.mapProvider(row) : null
  }

  getProviderEncryptedKey(id: string): string | null {
    const row = this.db
      .prepare('SELECT api_key_encrypted FROM model_providers WHERE id = ?')
      .get(id) as { api_key_encrypted: string | null } | undefined
    return row?.api_key_encrypted ?? null
  }

  getDefaultProvider(): ModelProvider | null {
    const row = this.db
      .prepare('SELECT * FROM model_providers WHERE is_default = 1 LIMIT 1')
      .get() as Record<string, unknown> | undefined
    if (row) return this.mapProvider(row)
    const fallback = this.db
      .prepare('SELECT * FROM model_providers ORDER BY created_at ASC LIMIT 1')
      .get() as Record<string, unknown> | undefined
    return fallback ? this.mapProvider(fallback) : null
  }

  upsertProvider(input: {
    id?: string
    name: string
    type: ProviderType
    config: ModelProviderConfig
    apiKeyEncrypted?: string | null
    isDefault?: boolean
    maskEnabled?: boolean
    status?: string
  }): ModelProvider {
    const ts = nowIso()
    const id = input.id || genId('prov')
    const existing = this.getProvider(id)

    const tx = this.db.transaction(() => {
      if (input.isDefault) {
        this.db.prepare('UPDATE model_providers SET is_default = 0').run()
      }

      if (existing) {
        const nextKey =
          input.apiKeyEncrypted !== undefined
            ? input.apiKeyEncrypted
            : this.getProviderEncryptedKey(id)
        this.db
          .prepare(
            `UPDATE model_providers
             SET name = ?, type = ?, config_json = ?, api_key_encrypted = ?,
                 is_default = ?, mask_enabled = ?, status = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(
            input.name,
            input.type,
            JSON.stringify(input.config),
            nextKey,
            input.isDefault !== undefined ? (input.isDefault ? 1 : 0) : existing.isDefault ? 1 : 0,
            input.maskEnabled !== undefined
              ? input.maskEnabled
                ? 1
                : 0
              : existing.maskEnabled
                ? 1
                : 0,
            input.status ?? existing.status,
            ts,
            id
          )
      } else {
        this.db
          .prepare(
            `INSERT INTO model_providers
             (id, name, type, config_json, api_key_encrypted, is_default, mask_enabled, status, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            id,
            input.name,
            input.type,
            JSON.stringify(input.config),
            input.apiKeyEncrypted ?? null,
            input.isDefault ? 1 : 0,
            input.maskEnabled ? 1 : 0,
            input.status ?? 'configured',
            ts,
            ts
          )
      }
    })
    tx()
    return this.getProvider(id)!
  }

  setDefaultProvider(id: string): ModelProvider {
    const existing = this.getProvider(id)
    if (!existing) throw new Error(`Provider not found: ${id}`)
    const ts = nowIso()
    const tx = this.db.transaction(() => {
      this.db.prepare('UPDATE model_providers SET is_default = 0').run()
      this.db
        .prepare('UPDATE model_providers SET is_default = 1, updated_at = ? WHERE id = ?')
        .run(ts, id)
      // Sync task routes to the newly selected default engine so switching engine takes effect immediately
      this.db.prepare('UPDATE task_routes SET provider_id = ?, updated_at = ?').run(id, ts)
    })
    tx()
    return this.getProvider(id)!
  }

  updateProviderStatus(id: string, status: string): void {
    this.db
      .prepare('UPDATE model_providers SET status = ?, updated_at = ? WHERE id = ?')
      .run(status, nowIso(), id)
  }

  deleteProvider(id: string): void {
    const fallback = this.listProviders().find((p) => p.id !== id)
    if (!fallback) throw new Error('至少需要保留一个模型提供方')
    const tx = this.db.transaction(() => {
      this.db
        .prepare('UPDATE task_routes SET provider_id = ?, updated_at = ? WHERE provider_id = ?')
        .run(fallback.id, nowIso(), id)
      this.db.prepare('DELETE FROM model_providers WHERE id = ?').run(id)
      const def = this.getDefaultProvider()
      if (!def || !def.isDefault) {
        this.db.prepare('UPDATE model_providers SET is_default = 1 WHERE id = ?').run(fallback.id)
      }
    })
    tx()
  }

  getTaskRoutes(): TaskRoute[] {
    const rows = this.db
      .prepare('SELECT * FROM task_routes ORDER BY task_type ASC')
      .all() as Array<Record<string, unknown>>
    return rows.map((r) => ({
      taskType: r.task_type as TaskRouteType,
      providerId: String(r.provider_id),
      modelOverride: r.model_override ? String(r.model_override) : null,
      updatedAt: String(r.updated_at)
    }))
  }

  setTaskRoute(taskType: TaskRouteType, providerId: string, modelOverride?: string | null): TaskRoute {
    const ts = nowIso()
    this.db
      .prepare(
        `INSERT INTO task_routes (task_type, provider_id, model_override, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(task_type) DO UPDATE SET
           provider_id = excluded.provider_id,
           model_override = excluded.model_override,
           updated_at = excluded.updated_at`
      )
      .run(taskType, providerId, modelOverride ?? null, ts)
    return {
      taskType,
      providerId,
      modelOverride: modelOverride ?? null,
      updatedAt: ts
    }
  }

  logAudit(action: string, entityType: string, entityId: string | null, detail: Record<string, unknown> = {}): void {
    // Never log secrets or full document text
    const safeDetail: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(detail)) {
      if (/key|token|secret|password|auth/i.test(k)) {
        safeDetail[k] = '[REDACTED]'
      } else if (typeof v === 'string' && v.length > 200) {
        safeDetail[k] = v.slice(0, 200) + '…'
      } else {
        safeDetail[k] = v
      }
    }
    this.db
      .prepare(
        'INSERT INTO audit_logs (id, action, entity_type, entity_id, detail_json, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(genId('aud'), action, entityType, entityId, JSON.stringify(safeDetail), nowIso())
  }

  private mapProvider(r: Record<string, unknown>): ModelProvider {
    const type = r.type as ProviderType
    let name = String(r.name)
    let config = safeJsonParse<ModelProviderConfig>(String(r.config_json), {})
    if (type === 'ccr') {
      // Read legacy rows without rewriting stored secrets, default flags or task routes.
      if (r.id === 'ccr' && ['本地 CCR（Claude Code Router）', '本地 CCR / Claude Code CLI', '本地 CCR'].includes(name)) {
        name = CLAUDE_CLI_NAME
      }
      const legacy = (config as { cliCmd?: string }).cliCmd?.trim().replace(/\s+-p$/, '')
      const oldPath = legacy && /[\\/]claude(?:\.exe|\.cmd)?$/i.test(legacy) ? legacy : ''
      config = {
        binPath: config.binPath ?? oldPath,
        timeoutMs: config.timeoutMs,
        maxConcurrency: config.maxConcurrency,
        desc: CLAUDE_CLI_DESC
      }
    }
    return {
      id: String(r.id),
      name,
      type,
      config,
      hasApiKey: Boolean(r.api_key_encrypted),
      isDefault: Boolean(r.is_default),
      maskEnabled: Boolean(r.mask_enabled),
      status: String(r.status),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at)
    }
  }
}
