import { Readable } from 'node:stream'
import { expect, it, vi } from 'vitest'
import type { ModelProvider } from '../../src/shared/types/domain'
import { buildClaudeArgs, CcrProviderAdapter, readClaudeResult } from '../../src/worker/models/providers/ccr'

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

it('healthCheck verifies real gateway call and classifies upstream HTTP 502 transparently', async () => {
  const provider: ModelProvider = {
    id: 'ccr',
    name: '本地 CCR',
    type: 'ccr',
    config: { endpoint: 'http://127.0.0.1:3456/v1/messages', mode: 'gateway' },
    hasApiKey: false,
    isDefault: true,
    maskEnabled: false,
    status: 'online',
    createdAt: '',
    updatedAt: ''
  }
  const adapter = new CcrProviderAdapter(provider, null) as unknown as {
    healthCheck: () => Promise<{ ok: boolean; detail: string }>
    probeGateway: () => Promise<{ ok: boolean; status?: number }>
    streamViaGateway: () => AsyncGenerator<{ type: 'text' | 'done'; delta?: string }>
  }

  vi.spyOn(adapter, 'probeGateway').mockResolvedValue({ ok: true, status: 200 })
  vi.spyOn(adapter, 'streamViaGateway').mockImplementation(async function* () {
    yield { type: 'text', delta: '{"ok":true}' }
    yield { type: 'done' }
  })
  const okRes = await adapter.healthCheck()
  expect(okRes.ok).toBe(true)
  expect(okRes.detail).toContain('CCR 本地网关')

  vi.spyOn(adapter, 'streamViaGateway').mockImplementation(async function* () {
    throw new Error('CCR 网关请求失败 (HTTP 502): SECRET_BODY')
  })
  const failRes = await adapter.healthCheck()
  expect(failRes.ok).toBe(false)
  expect(failRes.detail).toContain('HTTP 502')
  expect(failRes.detail).not.toContain('SECRET_BODY')
})
