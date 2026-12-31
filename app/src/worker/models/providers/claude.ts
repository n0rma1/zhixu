import { spawn } from 'child_process'
import os from 'os'
import { createInterface } from 'node:readline'
import type { Readable } from 'node:stream'
import type { ModelProvider } from '../../../shared/types/domain'
import { discoverClaudeBinary, getEnrichedEnv } from '../cli-discovery'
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

function classifyClaudeTestError(err: unknown, signal: AbortSignal): string {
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

// Keep the persisted provider type so existing task routes and overrides continue to work.
export const CLAUDE_CLI_NOT_FOUND = '未找到 Claude Code CLI，请检查可执行路径或安装 Claude Code。'

export class ClaudeProviderAdapter implements ModelProviderAdapter {
  readonly id: string
  readonly name: string
  readonly type = 'ccr' as const
  readonly maskEnabled: boolean

  constructor(private readonly provider: ModelProvider) {
    this.id = provider.id
    this.name = provider.name
    this.maskEnabled = provider.maskEnabled
  }

  async healthCheck(): Promise<ProviderHealthResult> {
    const start = Date.now()
    const bin = discoverClaudeBinary(this.provider.config.binPath)
    if (!bin) return { ok: false, latencyMs: Date.now() - start, detail: CLAUDE_CLI_NOT_FOUND }
    const channelLabel = `本机 Claude Code CLI（${bin}）`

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
      for await (const chunk of this.streamViaCli(req, bin)) {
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
        detail: `通道：${channelLabel} · ${classifyClaudeTestError(err, signal)}`
      }
    }
  }

  async *streamChat(req: ModelRequest): AsyncIterable<ModelStreamChunk> {
    const bin = discoverClaudeBinary(this.provider.config.binPath)
    if (!bin) throw new Error(CLAUDE_CLI_NOT_FOUND)
    yield* this.streamViaCli(req, bin)
  }

  private async *streamViaCli(req: ModelRequest, bin: string): AsyncIterable<ModelStreamChunk> {
    const prompt = req.messages.map((m) => `[${m.role.toUpperCase()}]\n${m.content}`).join('\n\n')
    const env = getEnrichedEnv()
    const structured = req.maxServerRetries !== undefined
    const args = buildClaudeArgs(structured)
    req.signal?.throwIfAborted()

    const child = spawn(bin, args, {
      cwd: os.tmpdir(),
      stdio: ['pipe', 'pipe', 'pipe'],
      env,
      shell: process.platform === 'win32' && /\.cmd$/i.test(bin)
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
      if (stderrBuf.length < 200) stderrBuf += d.toString('utf8').slice(0, 200 - stderrBuf.length)
    })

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
      // In text mode Claude prints some upstream failures to stdout. Check the
      // process exit status before handing the final answer to knowledge extraction.
      let text = ''
      child.stdout.setEncoding('utf8')
      for await (const chunk of child.stdout) text += chunk
      const exitCode = await exit
      req.signal?.throwIfAborted()
      if (exitCode !== 0) {
        const status = (stderrBuf + '\n' + text).match(/(?:API Error:|HTTP)\s*([45]\d\d)\b/i)?.[1]
        throw new Error(status ? `Claude Code HTTP ${status}` : 'Claude Code CLI 调用失败，请检查登录状态和网络连接。')
      }
      if (text) yield { type: 'text', delta: text }
      yield { type: 'done' }
    } finally {
      req.signal?.removeEventListener('abort', onAbort)
      if (structured && child.exitCode === null && child.signalCode === null) onAbort()
    }
  }
}
