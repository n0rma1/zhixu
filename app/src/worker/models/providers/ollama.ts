import type { ModelProvider } from '../../../shared/types/domain'
import type { ModelProviderAdapter, ModelRequest, ModelStreamChunk, ProviderHealthResult } from '../types'

/**
 * Local Ollama Adapter (inherits strict local GGUF verification from docs/pmstudio_model.py).
 */
export class OllamaProviderAdapter implements ModelProviderAdapter {
  readonly id: string
  readonly name: string
  readonly type = 'ollama' as const
  readonly maskEnabled = false

  constructor(private readonly provider: ModelProvider) {
    this.id = provider.id
    this.name = provider.name
  }

  private getEndpoint(): string {
    return (this.provider.config.endpoint || 'http://127.0.0.1:11434').replace(/\/$/, '')
  }

  private getModel(): string {
    return this.provider.config.model || 'qwen2.5:14b'
  }

  private isStrictlyLocalGguf(entry: Record<string, unknown>): boolean {
    const details = entry.details as Record<string, unknown> | undefined
    if (!details || details.format !== 'gguf') return false
    for (const obj of [entry, details]) {
      for (const [k, v] of Object.entries(obj)) {
        if ((k.startsWith('remote') || k.startsWith('cloud')) && v) return false
      }
    }
    return true
  }

  async healthCheck(): Promise<ProviderHealthResult> {
    const start = Date.now()
    const endpoint = this.getEndpoint()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 3000)
    try {
      const res = await fetch(`${endpoint}/api/tags`, { signal: controller.signal })
      if (!res.ok) {
        return {
          ok: false,
          latencyMs: Date.now() - start,
          detail: `本机 Ollama 返回 HTTP ${res.status}`
        }
      }
      const data = (await res.json()) as { models?: Array<Record<string, unknown>> }
      const models = data.models || []
      const localCount = models.filter((m) => this.isStrictlyLocalGguf(m)).length
      return {
        ok: true,
        latencyMs: Date.now() - start,
        detail: `本机 Ollama 运行中（发现 ${localCount} 个本地 GGUF 模型）`
      }
    } catch {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        detail: `无法连接本机 Ollama（${endpoint}），离线模式可按需启动 Ollama`
      }
    } finally {
      clearTimeout(timer)
    }
  }

  async *streamChat(req: ModelRequest): AsyncIterable<ModelStreamChunk> {
    const endpoint = this.getEndpoint()
    const model = this.getModel()

    if (this.provider.config.strictLocalOnly) {
      const tagsRes = await fetch(`${endpoint}/api/tags`, { signal: req.signal })
      if (!tagsRes.ok) throw new Error('无法验证 Ollama 本地模型列表')
      const data = (await tagsRes.json()) as { models?: Array<Record<string, unknown>> }
      const found = (data.models || []).find(
        (m) => m.name === model && this.isStrictlyLocalGguf(m)
      )
      if (!found) {
        throw new Error(`严格离线模式拦截：模型「${model}」不是本机 GGUF 模型或未下载`)
      }
    }

    const res = await fetch(`${endpoint}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model,
        messages: req.messages,
        stream: true,
        options: { temperature: req.temperature ?? 0.2 }
      }),
      signal: req.signal
    })

    if (!res.ok || !res.body) {
      throw new Error(`Ollama 请求失败 (HTTP ${res.status})`)
    }

    const reader = res.body.getReader()
    const decoder = new TextDecoder('utf-8')
    let buf = ''
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buf += decoder.decode(value, { stream: true })
        const lines = buf.split('\n')
        buf = lines.pop() ?? ''
        for (const line of lines) {
          if (!line.trim()) continue
          try {
            const parsed = JSON.parse(line) as { message?: { content?: string }; done?: boolean }
            if (parsed.message?.content) {
              yield { type: 'text', delta: parsed.message.content }
            }
            if (parsed.done) yield { type: 'done' }
          } catch {
            // ignore
          }
        }
      }
      yield { type: 'done' }
    } finally {
      reader.releaseLock()
    }
  }
}
