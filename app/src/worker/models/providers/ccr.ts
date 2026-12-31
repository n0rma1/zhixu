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

  private probeCliBinary(cli: DiscoveredClaudeCli): Promise<{ ok: boolean; version: string }> {
    return new Promise((resolve) => {
      const child = spawn(cli.binPath, ['--version'], {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: getEnrichedEnv(),
        shell: process.platform === 'win32'
      })
      let out = ''
      let err = ''
      child.stdout.on('data', (d) => (out += d.toString()))
      child.stderr.on('data', (d) => (err += d.toString()))
      child.on('error', () => resolve({ ok: false, version: '' }))
      child.on('close', (code) =>
        resolve({ ok: code === 0, version: (out || err).trim().split('\n')[0] || '' })
      )
    })
  }

  async healthCheck(): Promise<ProviderHealthResult> {
    const start = Date.now()
    const endpoint = this.getEndpoint()
    const discoveredCli = discoverCcrOrClaudeCli(this.provider.config.cliCmd)

    if (this.getMode() === 'gateway') {
      const gw = await this.probeGateway(endpoint)
      if (gw.ok) {
        return {
          ok: true,
          latencyMs: Date.now() - start,
          detail: `CCR 本地网关在线（HTTP ${gw.status} · ${endpoint}）`
        }
      }

      // Gateway not running: check if local ccr / claude CLI is ready as automatic fallback
      if (discoveredCli) {
        const cliCheck = await this.probeCliBinary(discoveredCli)
        if (cliCheck.ok) {
          const label = discoveredCli.kind === 'ccr' ? '本机 CCR CLI' : '本机 Claude Code CLI'
          return {
            ok: true,
            latencyMs: Date.now() - start,
            detail: `已探测到 ${label} 就绪（${discoveredCli.binPath} · ${cliCheck.version}）；CCR 网关未监听时将自动走本地 CLI 调用`
          }
        }
      }

      return {
        ok: false,
        latencyMs: Date.now() - start,
        detail: `未检测到运行中的 CCR 网关（${endpoint}）或本机 claude/ccr CLI。请执行 "ccr start" 或安装 Claude Code CLI。`
      }
    }

    // Explicit CLI mode
    if (!discoveredCli) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        detail: '未在本机 PATH 或常见目录检测到 ccr / claude CLI'
      }
    }
    const cliCheck = await this.probeCliBinary(discoveredCli)
    return {
      ok: cliCheck.ok,
      latencyMs: Date.now() - start,
      detail: cliCheck.ok
        ? `本地 CLI 就绪（${discoveredCli.binPath} · ${cliCheck.version}）`
        : `本地 CLI 检测失败（${discoveredCli.binPath}）`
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
    const args = cli.kind === 'ccr' ? ['code', '-p'] : structured
      ? ['-p', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--tools', '']
      : ['-p', '--output-format', 'text']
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
