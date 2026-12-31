import { baseUrl, cloudConfigIssue } from '../../../shared/cloud-model'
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
    const base = baseUrl(this.provider.config.endpoint)
    if (this.type === 'anthropic') return base.replace(/\/v1$/, '')
    if (this.type === 'gemini') return base.replace(/\/v1beta$/, '')
    return base
  }

  private getModel(): string {
    return this.provider.config.model?.trim() || ''
  }

  private configIssue() {
    return cloudConfigIssue(baseUrl(this.provider.config.endpoint), this.getModel()) ||
      (!this.apiKey ? '请在模型设置中填写有效的 API Key' : undefined)
  }

  async healthCheck(): Promise<ProviderHealthResult> {
    const issue = this.configIssue()
    if (issue) return { ok: false, latencyMs: 0, detail: issue }
    const start = Date.now()
    const signal = AbortSignal.timeout(30000)
    try {
      let received = false
      for await (const chunk of this.streamChat({
        taskType: 'qa', maxTokens: 64, signal,
        messages: [{ role: 'user', content: '连接测试。请只回复 OK。' }]
      })) {
        if (chunk.type === 'text' && chunk.delta?.trim()) received = true
      }
      return { ok: received, latencyMs: Date.now() - start,
        detail: received ? `模型 ${this.getModel()} 已返回内容` : '接口未返回文本，请核对模型 ID 和协议' }
    } catch (err) {
      const status = err instanceof Error ? err.message.match(/HTTP \d{3}/)?.[0] : undefined
      return { ok: false, latencyMs: Date.now() - start, detail: signal.aborted
        ? '模型测试超时' : `${status || '连接失败'}，请核对协议、Base URL、模型 ID 和 API Key` }
    }
  }

  async *streamChat(req: ModelRequest): AsyncIterable<ModelStreamChunk> {
    const issue = this.configIssue()
    if (issue) throw new Error(issue)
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
      redirect: 'error',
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
      redirect: 'error',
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
    const url = `${this.getBaseUrl()}/v1beta/models/${encodeURIComponent(this.getModel())}:generateContent`
    const prompt = req.messages.map((m) => `${m.role}: ${m.content}`).join('\n\n')
    const res = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': this.apiKey! },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: req.temperature ?? 0.2, maxOutputTokens: req.maxTokens }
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
