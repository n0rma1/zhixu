import { spawn } from 'child_process'
import os from 'os'
import type { ModelProvider } from '../../../shared/types/domain'
import { discoverCodexBinary, getEnrichedEnv } from '../cli-discovery'
import type { ModelProviderAdapter, ModelRequest, ModelStreamChunk, ProviderHealthResult } from '../types'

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

    return new Promise((resolve) => {
      const child = spawn(bin, ['--version'], {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: getEnrichedEnv(),
        shell: process.platform === 'win32'
      })
      let out = ''
      let err = ''
      child.stdout.on('data', (d) => (out += d.toString()))
      child.stderr.on('data', (d) => (err += d.toString()))
      child.on('error', (e) =>
        resolve({
          ok: false,
          latencyMs: Date.now() - start,
          detail: `无法执行 Codex CLI（${bin}）：${e.message}`
        })
      )
      child.on('close', (code) =>
        resolve({
          ok: code === 0,
          latencyMs: Date.now() - start,
          detail:
            code === 0
              ? `Codex CLI 就绪（${bin} · ${(out || err).trim()} · 强制 --sandbox read-only）`
              : `Codex CLI 检测失败（${bin} · exit ${code}）`
        })
      )
    })
  }

  async *streamChat(req: ModelRequest): AsyncIterable<ModelStreamChunk> {
    const bin = this.resolveBinaryPath()
    if (!bin) {
      throw new Error('未检测到本机 Codex CLI 可执行文件')
    }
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

    child.stdin.write(prompt)
    child.stdin.end()

    let stderrBuf = ''
    child.stderr.on('data', (d) => {
      stderrBuf += d.toString('utf8')
    })

    let lineBuf = ''
    let emittedAny = false

    try {
      for await (const chunk of child.stdout) {
        lineBuf += chunk.toString('utf8')
        const lines = lineBuf.split('\n')
        lineBuf = lines.pop() ?? ''

        for (const rawLine of lines) {
          const line = rawLine.trim()
          if (!line) continue
          try {
            const evt = JSON.parse(line) as Record<string, unknown>
            const text = this.extractTextFromCodexEvent(evt)
            if (text) {
              emittedAny = true
              yield { type: 'text', delta: text }
            }
          } catch {
            emittedAny = true
            yield { type: 'text', delta: line + '\n' }
          }
        }
      }

      if (lineBuf.trim()) {
        try {
          const evt = JSON.parse(lineBuf.trim()) as Record<string, unknown>
          const text = this.extractTextFromCodexEvent(evt)
          if (text) {
            emittedAny = true
            yield { type: 'text', delta: text }
          }
        } catch {
          emittedAny = true
          yield { type: 'text', delta: lineBuf }
        }
      }

      const exitCode = await new Promise<number | null>((resolve) => {
        if (child.exitCode !== null) resolve(child.exitCode)
        else child.once('close', (c) => resolve(c))
      })

      if (exitCode !== 0 && !emittedAny) {
        throw new Error(`Codex CLI 执行失败 (code=${exitCode}): ${stderrBuf.slice(0, 200)}`)
      }

      yield { type: 'done' }
    } finally {
      req.signal?.removeEventListener('abort', killChild)
    }
  }

  private extractTextFromCodexEvent(evt: Record<string, unknown>): string | null {
    if (evt.type === 'item.completed' && evt.item && typeof evt.item === 'object') {
      const item = evt.item as Record<string, unknown>
      if ((item.type === 'agent_message' || item.type === 'message') && typeof item.text === 'string') {
        return item.text
      }
    }
    if (typeof evt.delta === 'string') return evt.delta
    if (evt.type === 'agent_message' && typeof evt.text === 'string') return evt.text
    return null
  }
}
