import type { ModelProvider, TaskRouteType } from '../../shared/types/domain'
import type { Repositories } from '../db/seed'
import { DesensitizationSession } from './desensitizer'
import { ClaudeProviderAdapter } from './providers/claude'
import { CloudProviderAdapter } from './providers/cloud'
import { CodexProviderAdapter } from './providers/codex'
import { OllamaProviderAdapter } from './providers/ollama'
import type { ModelProviderAdapter, ModelRequest, ModelStreamChunk, ProviderHealthResult } from './types'

export type SecretResolver = (encryptedBase64: string) => Promise<string | null>

export class ModelGateway {
  constructor(
    private readonly repos: Repositories,
    private readonly decryptSecret: SecretResolver
  ) {}

  async createAdapter(provider: ModelProvider): Promise<ModelProviderAdapter> {
    switch (provider.type) {
      case 'ccr':
        return new ClaudeProviderAdapter(provider)
      case 'codex':
        return new CodexProviderAdapter(provider)
      case 'ollama':
        return new OllamaProviderAdapter(provider)
      case 'openai':
      case 'anthropic':
      case 'gemini': {
        const encrypted = this.repos.settings.getProviderEncryptedKey(provider.id)
        const apiKey = encrypted ? await this.decryptSecret(encrypted) : null
        return new CloudProviderAdapter(provider, apiKey)
      }
    }
  }

  resolveProviderForTask(taskType: Exclude<TaskRouteType, 'embedding'>, overrideId?: string): ModelProvider {
    if (overrideId) {
      const explicit = this.repos.settings.getProvider(overrideId)
      if (explicit) return explicit
    }
    const routes = this.repos.settings.getTaskRoutes()
    const route = routes.find((r) => r.taskType === taskType)
    if (route) {
      const routed = this.repos.settings.getProvider(route.providerId)
      if (routed) return routed
    }
    const def = this.repos.settings.getDefaultProvider()
    if (!def) throw new Error('未配置任何模型提供方')
    return def
  }

  async testConnection(providerId: string): Promise<ProviderHealthResult> {
    const prov = this.repos.settings.getProvider(providerId)
    if (!prov) {
      return { ok: false, latencyMs: 0, detail: '未找到指定模型提供方' }
    }
    const adapter = await this.createAdapter(prov)
    const res = await adapter.healthCheck()
    this.repos.settings.updateProviderStatus(providerId, res.ok ? 'online' : 'offline')
    return res
  }

  async *streamChat(req: ModelRequest): AsyncIterable<ModelStreamChunk & { providerName?: string }> {
    const provider = this.resolveProviderForTask(req.taskType, req.providerIdOverride)
    const adapter = await this.createAdapter(provider)
    const settings = this.repos.settings.getSettings()

    const isCloud =
      provider.type === 'openai' || provider.type === 'anthropic' || provider.type === 'gemini'
    const shouldMask = isCloud && provider.maskEnabled && settings.desensitize.enabledForCloud

    let session: DesensitizationSession | null = null
    let effectiveMessages = req.messages

    if (shouldMask) {
      const extraClients = this.repos.projects
        .listProjects(true)
        .map((p) => p.profile.client.split('（')[0]?.trim())
        .filter((x): x is string => Boolean(x && x.length >= 2))
      session = new DesensitizationSession(settings.desensitize, extraClients)
      effectiveMessages = req.messages.map((m) => ({
        role: m.role,
        content: session!.maskText(m.content)
      }))
    }

    for await (const chunk of adapter.streamChat({ ...req, messages: effectiveMessages })) {
      if (chunk.type === 'text' && chunk.delta) {
        const text = session ? session.unmaskStreamChunk(chunk.delta) : chunk.delta
        if (text) yield { type: 'text', delta: text, providerName: provider.name }
      } else if (chunk.type === 'done') {
        if (session) {
          const tail = session.flushStream()
          if (tail) yield { type: 'text', delta: tail, providerName: provider.name }
        }
        yield { ...chunk, providerName: provider.name }
      } else {
        yield { ...chunk, providerName: provider.name }
      }
    }
  }

  async completeText(req: ModelRequest): Promise<{ text: string; providerName: string }> {
    const provider = this.resolveProviderForTask(req.taskType, req.providerIdOverride)
    let out = ''
    for await (const chunk of this.streamChat(req)) {
      if (chunk.type === 'text' && chunk.delta) out += chunk.delta
    }
    return { text: out, providerName: provider.name }
  }
}
