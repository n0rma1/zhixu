import { spawn } from 'child_process'
import os from 'os'
import { createInterface } from 'node:readline'
import type { Readable } from 'node:stream'
import type { ModelProvider } from '../../../shared/types/domain'
import {
  detectCcrConfigPort,
  discoverCcrOrClaudeCli,
  getEnrichedEnv,
  type DiscoveredClaudeCli
} from '../cli-discovery'
import type { ModelProviderAdapter, ModelRequest, ModelStreamChunk, ProviderHealthResult } from '../types'

/**
 * Builds slim non-interactive Claude Code CLI arguments that avoid loading
 * unrelated user skills, slash commands, MCP plugins, or persisting sessions.
 */
export function buildClaudeArgs(structured: boolean): string[] {
  const base = [
    '-p',
    '--output-format',
    structured ? 'stream-json' : 'text',
    ...(structured ? ['--verbose'] : []),
    '--no-session-persistence',
    '--tools',
    '',
    '--disable-slash-commands',
    '--strict-mcp-config'
  ]
  return base
}

function classifyCcrTestError(err: unknown, signal: AbortSignal): string {
  if (signal.aborted || /TimeoutError|AbortError/.test((err as Error)?.name)) {
    return '45 秒内未收到模型响应（请求超时），请检查网络或上游服务状态'
  }
  const msg = err instanceof Error ? err.message : ''
  const code = msg.match(/(?:HTTP\s*|API Error:\s*)([45]\d\d)\b/i)?.[1]
  if (code?.startsWith('5')) return `模型上游服务暂时不可用（HTTP ${code}），请稍后重试或切换模型`
  if (code === '429') return '模型请求受限或额度不足（HTTP 429），请稍后重试'
  if (code === '401' || code === '403' || /API Key|not logged in|authentication/i.test(msg)) {
    return '模型认证或登录状态异常，请检查登录状态或密钥配置'
  }
  if (code) return `模型拒绝请求（HTTP ${code}），请检查模型与接口配置`
  return '实际调用未完成，请检查本地服务、登录状态与网络连接'
}

// A text-only CLI hides upstream retry statuses until after our own timeout.
// Consume only the final result, never tool output, reasoning or intermediate messages.
export async function readClaudeResult(stdout: Readable, maxRetries: number, signal?: AbortSignal) {
  const lines = createInterface({ input: stdout, crlfDelay: Infinity })
  let failures = 0
  let lastStatus: number | undefined
  for await (const line of lines) {
    let event
    try { event = JSON.parse(line) } catch { continue }
    if (event?.type === 'system' && event.subtype === 'api_retry') {
      const status = Number(event.error_status)
      lastStatus = Number.isInteger(status) && status >= 400 && status < 600 ? status : undefined
      if (lastStatus && lastStatus >= 500 && ++failures > maxRetries) {
        throw new Error(`Claude Code HTTP ${lastStatus}`)
      }
    }
    if (event?.type !== 'result') continue
    if (event.is_error || event.subtype !== 'success') {
      const status = event.result?.match?.(/(?:API Error:|HTTP)\s*([45]\d\d)\b/i)?.[1] || lastStatus
      throw new Error(status ? `Claude Code HTTP ${status}` : 'Claude Code 调用失败')
    }
    if (typeof event.result !== 'string') throw new Error('Claude Code 未返回文本')
    return event.result
  }
  if (lastStatus) throw new Error(`Claude Code HTTP ${lastStatus}`)
  signal?.throwIfAborted()
  throw new Error('Claude Code 未返回结果')
}

/**
 * Local CCR (Claude Code Router) & Local Claude Code CLI Adapter — Default Preferred Engine.
 * 1) Gateway Direct Mode (default): probes CCR HTTP gateway (configured endpoint or ~/.claude-code-router/config.json port).
 *    If CCR gateway isn't running, seamlessly falls back to local `ccr` CLI or local Claude Code CLI (`claude -p`).
 * 2) CLI Subprocess Mode: invokes local `ccr code -p` or `claude -p` directly.
 */
export class CcrProviderAdapter implements ModelProviderAdapter {
  readonly id: string
  readonly name: string
  readonly type = 'ccr' as const
  readonly maskEnabled: boolean

  constructor(
    private readonly provider: ModelProvider,
    private readonly apiKey: string | null
  ) {
    this.id = provider.id
    this.name = provider.name
    this.maskEnabled = provider.maskEnabled
  }

  private getEndpoint(): string {
    const configured = this.provider.config.endpoint?.trim()
    if (configured) return configured
    const port = detectCcrConfigPort() || 3456
    return `http://127.0.0.1:${port}/v1/messages`
  }

  private getMode(): 'gateway' | 'cli' {
    return this.provider.config.mode === 'cli' ? 'cli' : 'gateway'
  }

  private async probeGateway(endpoint: string): Promise<{ ok: boolean; status?: number }> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 2500)
    try {
      const baseUrl = endpoint.replace(/\/v1\/messages\/?$/, '')
      const res = await fetch(baseUrl, { method: 'GET', signal: controller.signal })
      return { ok: res.status < 500, status: res.status }
    } catch {
      return { ok: false }
    } finally {
      clearTimeout(timer)
    }
  }

  async healthCheck(): Promise<ProviderHealthResult> {
    const start = Date.now()
    const endpoint = this.getEndpoint()
    const mode = this.getMode()
    const discoveredCli = discoverCcrOrClaudeCli(this.provider.config.cliCmd)

    let channelLabel = ''
    let routeMode: 'gateway' | 'cli' = 'cli'

    if (mode === 'gateway') {
      const gw = await this.probeGateway(endpoint)
      if (gw.ok) {
        routeMode = 'gateway'
        channelLabel = `CCR 本地网关（${endpoint}）`
      } else if (discoveredCli) {
        routeMode = 'cli'
        channelLabel =
          discoveredCli.kind === 'ccr'
            ? `本机 CCR CLI（${discoveredCli.binPath}，CCR 网关未监听自动回退）`
            : `本机 Claude Code CLI（${discoveredCli.binPath}，CCR 网关未监听自动回退）`
      } else {
        return {
          ok: false,
          latencyMs: Date.now() - start,
          detail: `未检测到运行中的 CCR 网关（${endpoint}）或本机 ccr / claude CLI。请执行 "ccr start" 或安装 Claude Code CLI。`
        }
      }
    } else {
      if (!discoveredCli) {
        return {
          ok: false,
          latencyMs: Date.now() - start,
          detail: '未在本机 PATH 或常见目录检测到 ccr / claude CLI'
        }
      }
      routeMode = 'cli'
      channelLabel =
        discoveredCli.kind === 'ccr'
          ? `本机 CCR CLI（${discoveredCli.binPath}）`
          : `本机 Claude Code CLI（${discoveredCli.binPath}）`
    }

    // Run a lightweight live call to verify actual upstream model reachability (catches HTTP 502/401/429)
    const signal = AbortSignal.timeout(45_000)
    const req: ModelRequest = {
      taskType: 'extract',
      jsonMode: true,
      maxServerRetries: 1,
      maxTokens: 64,
      signal,
      messages: [
        {
          role: 'user',
          content: '模型连接测试。不要使用工具或访问文件，仅返回 JSON 对象 {"ok":true}。'
        }
      ]
    }
    try {
      let out = ''
      const iter =
        routeMode === 'gateway'
          ? this.streamViaGateway(req, endpoint)
          : this.streamViaCli(req, discoveredCli!)
      for await (const chunk of iter) {
        if (chunk.type === 'text') out += chunk.delta || ''
      }
      const match = out.match(/\{[\s\S]*\}/)
      let ok = false
      if (match) {
        try {
          ok = (JSON.parse(match[0]) as { ok?: unknown })?.ok === true
        } catch {
          ok = false
        }
      }
      return {
        ok,
        latencyMs: Date.now() - start,
        detail: ok
          ? `实际调用通过 · 通道：${channelLabel}`
          : `通道 ${channelLabel} 已返回响应，但未收到预期测试 JSON`
      }
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        detail: `通道：${channelLabel} · ${classifyCcrTestError(err, signal)}`
      }
    }
  }

  async *streamChat(req: ModelRequest): AsyncIterable<ModelStreamChunk> {
    if (this.getMode() === 'cli') {
      yield* this.streamViaCli(req)
      return
    }

    const endpoint = this.getEndpoint()
    const gw = await this.probeGateway(endpoint)
    if (gw.ok) {
      yield* this.streamViaGateway(req, endpoint)
      return
    }

    // Seamless fallback to local ccr / claude CLI when CCR HTTP daemon isn't running
    const cli = discoverCcrOrClaudeCli(this.provider.config.cliCmd)
    if (cli) {
      yield* this.streamViaCli(req, cli)
      return
    }

    throw new Error(`CCR 网关（${endpoint}）未启动且未找到本机 ccr / claude CLI`)
  }

  private async *streamViaGateway(
    req: ModelRequest,
    endpoint: string
  ): AsyncIterable<ModelStreamChunk> {
    const systemText = req.messages
      .filter((m) => m.role === 'system')
      .map((m) => m.content)
      .join('\n\n')
    const chatMessages = req.messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({ role: m.role, content: m.content }))

    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'anthropic-version': '2023-06-01'
    }
    if (this.apiKey) {
      headers['x-api-key'] = this.apiKey
    }

    const body = {
      model: this.provider.config.routeModel || 'default',
      max_tokens: req.maxTokens ?? 4096,
      temperature: req.temperature ?? 0.2,
      stream: true,
      ...(systemText ? { system: systemText } : {}),
      messages: chatMessages
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: req.signal
    })

    if (!res.ok || !res.body) {
      const errText = await res.text().catch(() => '')
      throw new Error(`CCR 网关请求失败 (HTTP ${res.status}): ${errText.slice(0, 200)}`)
    }

    const reader = res.body.getReader()
    const decoder = new TextDecoder('utf-8')
    let buffer = ''

    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''

        for (const rawLine of lines) {
          const line = rawLine.trim()
          if (!line.startsWith('data:')) continue
          const dataStr = line.slice(5).trim()
          if (!dataStr || dataStr === '[DONE]') continue
          try {
            const evt = JSON.parse(dataStr) as Record<string, unknown>
            if (evt.type === 'content_block_delta') {
              const deltaObj = evt.delta as { type?: string; text?: string } | undefined
              if (deltaObj?.type === 'text_delta' && deltaObj.text) {
                yield { type: 'text', delta: deltaObj.text }
              }
            } else if (evt.type === 'message_stop') {
              yield { type: 'done' }
            }
          } catch {
            // Ignore malformed SSE comment/ping frames
          }
        }
      }
      yield { type: 'done' }
    } finally {
      reader.releaseLock()
    }
  }

  private async *streamViaCli(
    req: ModelRequest,
    resolved?: DiscoveredClaudeCli
  ): AsyncIterable<ModelStreamChunk> {
    const cli = resolved || discoverCcrOrClaudeCli(this.provider.config.cliCmd)
    if (!cli) {
      throw new Error('未检测到本机 ccr 或 claude CLI 可执行文件')
    }

    const prompt = req.messages.map((m) => `[${m.role.toUpperCase()}]\n${m.content}`).join('\n\n')
    const env = getEnrichedEnv()
    const structured = cli.kind === 'claude' && req.maxServerRetries !== undefined
    const args = cli.kind === 'ccr' ? ['code', '-p'] : buildClaudeArgs(structured)
    req.signal?.throwIfAborted()

    const child = spawn(cli.binPath, args, {
      cwd: os.tmpdir(),
      stdio: ['pipe', 'pipe', 'pipe'],
      env,
      shell: process.platform === 'win32'
    })

    const onAbort = () => {
      try {
        child.kill('SIGTERM')
      } catch {
        // ignore
      }
    }
    req.signal?.addEventListener('abort', onAbort, { once: true })

    // Subscribe before reading stdout so a quick failure or signal cannot lose the close event.
    const exit = new Promise<number | null>((resolve) => {
      child.once('close', resolve)
      child.once('error', () => resolve(-1))
    })
    child.stdin.on('error', () => onAbort())
    child.stdin.end(prompt)

    let stderrBuf = ''
    child.stderr.on('data', (d) => {
      if (stderrBuf.length < 200) stderrBuf += d.toString('utf8')
    })

    let emitted = false
    try {
      if (structured) {
        const result = await readClaudeResult(child.stdout, req.maxServerRetries!, req.signal)
        const code = await exit
        req.signal?.throwIfAborted()
        if (code !== 0) throw new Error('Claude Code 异常退出')
        yield { type: 'text', delta: result }
        yield { type: 'done' }
        return
      }
      for await (const chunk of child.stdout) {
        const text = chunk.toString('utf8')
        if (text) {
          emitted = true
          yield { type: 'text', delta: text }
        }
      }
      const exitCode = await exit
      req.signal?.throwIfAborted()
      if (exitCode !== 0 && !emitted) {
        throw new Error(`本地 CLI 调用失败 (code=${exitCode}): ${stderrBuf.slice(0, 200)}`)
      }
      yield { type: 'done' }
    } finally {
      req.signal?.removeEventListener('abort', onAbort)
      if (structured && child.exitCode === null && child.signalCode === null) onAbort()
    }
  }
}
