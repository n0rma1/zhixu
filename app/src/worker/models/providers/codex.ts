import { spawn } from 'child_process'
import os from 'os'
import { createInterface } from 'node:readline'
import type { Readable } from 'node:stream'
import type { ModelProvider } from '../../../shared/types/domain'
import { discoverCodexBinary, getEnrichedEnv } from '../cli-discovery'
import type { ModelProviderAdapter, ModelRequest, ModelStreamChunk, ProviderHealthResult } from '../types'

// Only fixed messages may cross IPC. CLI diagnostics can contain private paths and request bodies.
export class CodexCliError extends Error {}

function cliError(info: string): CodexCliError {
  if (/rate.limit|usage.limit|quota|\b429\b/i.test(info)) {
    return new CodexCliError('Codex 请求受限或额度不足，请检查额度或稍后重试。')
  }
  if (/not logged in|unauthori[sz]ed|authentication|sign in|login|\b40[13]\b|refresh.token/i.test(info)) {
    return new CodexCliError('Codex 登录或授权失败，请检查本机 Codex 登录状态和模型权限。')
  }
  const status = info.match(/\b(5\d\d)\b/)?.[1]
  if (status) return new CodexCliError(`Codex 上游服务异常（HTTP ${status}），请稍后重试。`)
  if (/unexpected argument|invalid value|unrecognized option|unknown option|usage: codex/i.test(info)) {
    return new CodexCliError('Codex CLI 参数不兼容，请检查非交互参数或更新 CLI。')
  }
  if (/network|timed? ?out|connect|stream disconnected|dns|error sending request/i.test(info)) {
    return new CodexCliError('Codex 服务连接中断，请检查网络后重试。')
  }
  return new CodexCliError('Codex CLI 未完成请求，请在模型与系统设置中测试实际调用。')
}

// JSONL can contain warnings and interim assistant messages before the final answer.
export async function* readCodexEvents(stdout: Readable, jsonMode = false): AsyncGenerator<ModelStreamChunk> {
  let lastError = ''
  let answer = ''
  let partial = ''
  let completed = false
  for await (const line of createInterface({ input: stdout, crlfDelay: Infinity })) {
    let event
    try { event = JSON.parse(line) } catch { continue }
    if (event?.type === 'turn.failed') throw cliError(event.error?.message || event.message || lastError)
    if (event?.type === 'turn.completed') completed = true
    const item = event?.type === 'item.completed' ? event.item : event
    if (item?.type === 'error' && item.severity !== 'warning') {
      lastError = item.message || item.error?.message || 'error'
      continue
    }
    if ((item?.type === 'agent_message' || item?.type === 'message') && typeof item.text === 'string') {
      if (jsonMode) {
        if (item.phase !== 'commentary') answer = item.text
      } else yield { type: 'text', delta: item.text }
    } else if (typeof event?.delta === 'string') {
      if (jsonMode) partial += event.delta
      else yield { type: 'text', delta: event.delta }
    }
  }
  if (lastError && !completed) throw cliError(lastError)
  if (jsonMode && (answer || partial)) yield { type: 'text', delta: answer || partial }
}

/**
 * Local Codex CLI Adapter — Built-in Switchable Engine.
 * Security Redline R3: ALWAYS enforces `--sandbox read-only` so Codex can never mutate user files.
 */
export class CodexProviderAdapter implements ModelProviderAdapter {
  readonly id: string
  readonly name: string
  readonly type = 'codex' as const
  readonly maskEnabled: boolean

  constructor(private readonly provider: ModelProvider) {
    this.id = provider.id
    this.name = provider.name
    this.maskEnabled = provider.maskEnabled
  }

  resolveBinaryPath(): string | null {
    return discoverCodexBinary(this.provider.config.binPath)
  }

  /**
   * Builds safe non-interactive args, ALWAYS guaranteeing `--sandbox read-only`.
   */
  buildSafeArgs(): string[] {
    const raw = (this.provider.config.args || 'exec --json --ephemeral --sandbox read-only -')
      .trim()
      .split(/\s+/)
      .filter(Boolean)

    // Strip any unsafe sandbox overrides and force read-only
    const cleaned: string[] = []
    for (let i = 0; i < raw.length; i++) {
      if (raw[i] === '--sandbox' || raw[i] === '-s') {
        i++ // skip value
        continue
      }
      if (raw[i].startsWith('--sandbox=')) continue
      if (raw[i] === '--dangerously-bypass-approvals-and-sandbox' || raw[i] === '--full-auto') {
        continue
      }
      cleaned.push(raw[i])
    }

    if (cleaned[0] !== 'exec') cleaned.unshift('exec')
    if (!cleaned.includes('--json')) cleaned.splice(1, 0, '--json')
    if (!cleaned.includes('--ephemeral')) cleaned.splice(2, 0, '--ephemeral')
    if (!cleaned.includes('--skip-git-repo-check')) cleaned.splice(3, 0, '--skip-git-repo-check')

    // Insert mandatory read-only sandbox before stdin '-'
    const dashIdx = cleaned.lastIndexOf('-')
    if (dashIdx >= 0) {
      cleaned.splice(dashIdx, 0, '--sandbox', 'read-only')
    } else {
      cleaned.push('--sandbox', 'read-only', '-')
    }
    return cleaned
  }

  async healthCheck(): Promise<ProviderHealthResult> {
    const start = Date.now()
    const bin = this.resolveBinaryPath()
    if (!bin) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        detail:
          '未在 PATH、Homebrew/nvm 或 ChatGPT/Codex 桌面端中检测到 codex 可执行文件，请在设置中手工填写路径。'
      }
    }

    const signal = AbortSignal.timeout(60_000)
    try {
      let out = ''
      for await (const chunk of this.streamChat({
        taskType: 'extract', signal, jsonMode: true,
        messages: [{ role: 'user', content: '模型连接测试。不要使用工具或访问文件，仅返回 JSON 对象 {"ok":true}。' }]
      })) {
        if (chunk.type === 'text') out += chunk.delta || ''
      }
      const ok = /^\{\s*"ok"\s*:\s*true\s*\}$/.test(out.trim())
      return {
        ok, latencyMs: Date.now() - start,
        detail: ok ? `模型已返回有效测试结果 · 实际路径 ${bin}` : 'Codex 未返回预期的测试 JSON，请检查模型配置。'
      }
    } catch (error) {
      return {
        ok: false, latencyMs: Date.now() - start,
        detail: signal.aborted ? 'Codex 测试调用超过 60 秒，请检查服务连接。'
          : error instanceof CodexCliError ? error.message : 'Codex CLI 启动失败，请检查路径和执行权限。'
      }
    }
  }

  async *streamChat(req: ModelRequest): AsyncIterable<ModelStreamChunk> {
    const bin = this.resolveBinaryPath()
    if (!bin) {
      throw new Error('未检测到本机 Codex CLI 可执行文件')
    }
    req.signal?.throwIfAborted()
    const args = this.buildSafeArgs()
    const prompt = req.messages.map((m) => `[${m.role.toUpperCase()}]\n${m.content}`).join('\n\n')

    const child = spawn(bin, args, {
      cwd: os.tmpdir(),
      stdio: ['pipe', 'pipe', 'pipe'],
      env: getEnrichedEnv(),
      shell: process.platform === 'win32'
    })

    const killChild = () => {
      try {
        if (process.platform === 'win32' && child.pid) {
          spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'])
        } else {
          child.kill('SIGTERM')
        }
      } catch {
        // ignore
      }
    }

    req.signal?.addEventListener('abort', killChild, { once: true })

    const exit = new Promise<number | null>((resolve) => {
      child.once('close', resolve)
      child.once('error', () => resolve(-1))
    })
    let stderr = ''
    child.stderr.on('data', (d) => { stderr = (stderr + d.toString('utf8')).slice(-4096) })
    child.stdin.on('error', () => killChild())
    child.stdin.end(prompt)
    try {
      yield* readCodexEvents(child.stdout, req.jsonMode)
      const code = await exit
      req.signal?.throwIfAborted()
      if (code === -1) throw new CodexCliError('无法启动 Codex CLI，请检查路径和执行权限。')
      if (code !== 0) throw cliError(stderr)
      yield { type: 'done' }
    } finally {
      req.signal?.removeEventListener('abort', killChild)
      if (child.exitCode === null && child.signalCode === null) killChild()
    }
  }
}
