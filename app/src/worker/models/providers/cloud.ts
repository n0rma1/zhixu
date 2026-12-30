import type { ModelProvider } from '../../../shared/types/domain'
import type { ModelProviderAdapter, ModelRequest, ModelStreamChunk, ProviderHealthResult } from '../types'

/**
 * Cloud API Provider Adapter supporting OpenAI-compatible, Anthropic-compatible, and Google Gemini APIs.
 */
export class CloudProviderAdapter implements ModelProviderAdapter {
  readonly id: string
  readonly name: string
  readonly type: 'openai' | 'anthropic' | 'gemini'
  readonly maskEnabled: boolean

  constructor(
    private readonly provider: ModelProvider,
    private readonly apiKey: string | null
  ) {
    this.id = provider.id
    this.name = provider.name
    this.type = provider.type as 'openai' | 'anthropic' | 'gemini'
    this.maskEnabled = provider.maskEnabled
  }

  private getBaseUrl(): string {
    if (this.provider.config.endpoint) return this.provider.config.endpoint.replace(/\/$/, '')
    if (this.type === 'anthropic') return 'https://api.anthropic.com'
    if (this.type === 'gemini') return 'https://generativelanguage.googleapis.com'
    return 'https://api.openai.com/v1'
  }

  private getModel(): string {
    if (this.provider.config.model) return this.provider.config.model
    if (this.type === 'anthropic') return 'claude-3-5-sonnet-20241022'
    if (this.type === 'gemini') return 'gemini-2.0-flash'
    return 'deepseek-chat'
  }

  async healthCheck(): Promise<ProviderHealthResult> {
    const start = Date.now()
    if (!this.apiKey) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        detail: `尚未配置 API Key（请在设置中填写并加密存入系统密钥链）`
      }
    }
    const base = this.getBaseUrl()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 5000)
    try {
      const url =
        this.type === 'openai'
          ? `${base}/models`
          : this.type === 'gemini'
            ? `${base}/v1beta/models?key=${encodeURIComponent(this.apiKey)}`
            : `${base}/v1/models`
      const headers: Record<string, string> =
        this.type === 'anthropic'
          ? { 'x-api-key': this.apiKey, 'anthropic-version': '2023-06-01' }
          : this.type === 'openai'
            ? { Authorization: `Bearer ${this.apiKey}` }
            : {}
      const res = await fetch(url, { headers, signal: controller.signal })
      return {
        ok: res.ok,
        latencyMs: Date.now() - start,
        detail: res.ok
          ? `${this.name} 连接成功（HTTP ${res.status}）`
          : `${this.name} 返回 HTTP ${res.status}，请核对 Endpoint 与 API Key`
      }
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        detail: `无法连接到 ${base}：${err instanceof Error ? err.message : String(err)}`
      }
    } finally {
      clearTimeout(timer)
    }
  }

  async *streamChat(req: ModelRequest): AsyncIterable<ModelStreamChunk> {
    if (!this.apiKey) {
      throw new Error(`云端模型「${this.name}」尚未配置 API Key`)
    }
    if (this.type === 'anthropic') {
      yield* this.streamAnthropic(req)
    } else if (this.type === 'gemini') {
      yield* this.streamGemini(req)
    } else {
      yield* this.streamOpenAI(req)
    }
  }

  private async *streamOpenAI(req: ModelRequest): AsyncIterable<ModelStreamChunk> {
    const url = `${this.getBaseUrl()}/chat/completions`
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`
      },
      body: JSON.stringify({
        model: this.getModel(),
        messages: req.messages,
        temperature: req.temperature ?? 0.2,
        max_tokens: req.maxTokens ?? 4096,
        stream: true
      }),
      signal: req.signal
    })
    if (!res.ok || !res.body) {
      throw new Error(`OpenAI 兼容接口失败 (HTTP ${res.status})`)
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
        for (const raw of lines) {
          const line = raw.trim()
          if (!line.startsWith('data:')) continue
          const payload = line.slice(5).trim()
          if (!payload || payload === '[DONE]') continue
          try {
            const parsed = JSON.parse(payload) as {
              choices?: Array<{ delta?: { content?: string } }>
            }
            const delta = parsed.choices?.[0]?.delta?.content
            if (delta) yield { type: 'text', delta }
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

  private async *streamAnthropic(req: ModelRequest): AsyncIterable<ModelStreamChunk> {
    const url = `${this.getBaseUrl()}/v1/messages`
    const systemText = req.messages
      .filter((m) => m.role === 'system')
      .map((m) => m.content)
      .join('\n\n')
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': this.apiKey!,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: this.getModel(),
        max_tokens: req.maxTokens ?? 4096,
        temperature: req.temperature ?? 0.2,
        stream: true,
        ...(systemText ? { system: systemText } : {}),
        messages: req.messages.filter((m) => m.role !== 'system')
      }),
      signal: req.signal
    })
    if (!res.ok || !res.body) {
      throw new Error(`Anthropic 接口失败 (HTTP ${res.status})`)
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
        for (const raw of lines) {
          const line = raw.trim()
          if (!line.startsWith('data:')) continue
          const payload = line.slice(5).trim()
          if (!payload) continue
          try {
            const evt = JSON.parse(payload) as { type?: string; delta?: { text?: string } }
            if (evt.type === 'content_block_delta' && evt.delta?.text) {
              yield { type: 'text', delta: evt.delta.text }
            }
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

  private async *streamGemini(req: ModelRequest): AsyncIterable<ModelStreamChunk> {
    const url = `${this.getBaseUrl()}/v1beta/models/${encodeURIComponent(this.getModel())}:generateContent?key=${encodeURIComponent(this.apiKey!)}`
    const prompt = req.messages.map((m) => `${m.role}: ${m.content}`).join('\n\n')
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: req.temperature ?? 0.2 }
      }),
      signal: req.signal
    })
    if (!res.ok) throw new Error(`Gemini API 失败 (HTTP ${res.status})`)
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>
    }
    const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || ''
    if (text) yield { type: 'text', delta: text }
    yield { type: 'done' }
  }
}
