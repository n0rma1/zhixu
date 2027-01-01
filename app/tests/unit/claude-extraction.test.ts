import { Readable } from 'node:stream'
import { expect, it } from 'vitest'
import type { ModelProvider } from '../../src/shared/types/domain'
import { buildClaudeArgs, ClaudeProviderAdapter, readClaudeResult } from '../../src/worker/models/providers/claude'

const retry = '{"type":"system","subtype":"api_retry","error_status":502}\n'
const success = JSON.stringify({ type: 'result', subtype: 'success', result: '{"items":[]}' })

it('stops repeated upstream failures before a generic timeout hides their cause', async () => {
  await expect(readClaudeResult(Readable.from([retry.repeat(3), success]), 2)).rejects.toThrow('HTTP 502')
})

it('accepts recovery after two retries, ignoring partial assistant messages and split lines', async () => {
  const stdout = Readable.from([retry, retry, '{"type":"assistant","result":"ignore"}\n',success.slice(0,15),success.slice(15)])
  await expect(readClaudeResult(stdout, 2)).resolves.toBe('{"items":[]}')
})

it('does not treat a failed CLI result as personal knowledge', async () => {
  const error = JSON.stringify({ type: 'result', subtype: 'success', is_error: true, result: 'API Error: 403 private' })
  await expect(readClaudeResult(Readable.from([error]), 2)).rejects.toThrow(/^Claude Code HTTP 403$/)
})

it('builds slim Claude CLI args that disable slash skills, MCP plugins, tools, and session persistence', () => {
  const structured = buildClaudeArgs(true)
  expect(structured).toEqual([
    '-p',
    '--output-format',
    'stream-json',
    '--verbose',
    '--no-session-persistence',
    '--tools',
    '',
    '--disable-slash-commands',
    '--strict-mcp-config'
  ])

  const plain = buildClaudeArgs(false)
  expect(plain).toContain('--disable-slash-commands')
  expect(plain).toContain('--strict-mcp-config')
  expect(plain).toContain('--no-session-persistence')
  expect(plain).toContain('--tools')
  expect(plain).not.toContain('--verbose')
})

const provider: ModelProvider = {
  id: 'ccr',
  name: '本地 Claude Code CLI',
  type: 'ccr',
  config: { binPath: '/missing/claude' },
  hasApiKey: false,
  isDefault: true,
  maskEnabled: false,
  status: 'online',
  createdAt: '',
  updatedAt: ''
}

it('fails explicitly for an invalid CLI path instead of trying another transport', async () => {
  for (const binPath of ['/missing/claude', 'ccr code -p', '/usr/local/bin/ccr', 'claude --verbose']) {
    const adapter = new ClaudeProviderAdapter({ ...provider, config: { binPath } })
    expect(await adapter.healthCheck()).toMatchObject({ ok: false, detail: expect.stringContaining('Claude Code CLI') })
    await expect(adapter.streamChat({ taskType: 'qa', messages: [] })[Symbol.asyncIterator]().next()).rejects.toThrow('Claude Code CLI')
  }
})
