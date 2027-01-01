import { Readable } from 'node:stream'
import { expect, it, vi } from 'vitest'
import type { ModelProvider } from '../../src/shared/types/domain'
import { CodexProviderAdapter, readCodexEvents } from '../../src/worker/models/providers/codex'

async function read(events: object[]) {
  const data = Buffer.from(events.map(e => JSON.stringify(e)).join('\r\n'))
  const split = data.indexOf('经验') + 1
  const chunks = Readable.from([data.subarray(0, split), data.subarray(split)])
  let output = ''
  for await (const chunk of readCodexEvents(chunks, true)) output += chunk.delta
  return output
}

it('only returns the final JSON message, including UTF-8 split between chunks', async () => {
  const answer = '{"items":[{"index":1,"title":"经验","content":"核对字段"}]}'
  expect(await read([
    { type: 'item.completed', item: { type: 'error', severity: 'warning', message: 'config' } },
    { type: 'error', message: 'reconnecting' },
    { type: 'item.completed', item: { type: 'agent_message', phase: 'commentary', text: '{"example":1}' } },
    { type: 'item.completed', item: { type: 'agent_message', phase: 'final_answer', text: answer } },
    { type: 'turn.completed' }
  ])).toBe(answer)
})

it.each([
  ['HTTP 502', 'HTTP 502'], ['not logged in', '登录'], ['usage limit reached', '额度'],
  ['stream disconnected', '连接中断'], ['unexpected argument', '参数']
])('reports %s without leaking stderr or accepting partial output', async (message, hint) => {
  const result = read([
    { type: 'agent_message', text: 'partial' },
    { type: 'turn.failed', error: { message: message + ' SECRET' } }
  ])
  await expect(result).rejects.toThrow(hint)
  await expect(result).rejects.not.toThrow('SECRET')
})

it('tests real model output, not just binary presence', async () => {
  const provider = new CodexProviderAdapter({ id: 'codex', config: {} } as ModelProvider)
  vi.spyOn(provider, 'resolveBinaryPath').mockReturnValue('/path/to/codex')
  const stream = vi.spyOn(provider, 'streamChat').mockImplementationOnce(async function* () {
    yield { type: 'text', delta: 'codex-cli 0.1' }
  }).mockImplementationOnce(async function* () {
    yield { type: 'text', delta: '{"ok":true}' }
  })
  expect((await provider.healthCheck()).ok).toBe(false)
  expect((await provider.healthCheck()).ok).toBe(true)
  expect(stream.mock.calls[0][0].messages).toHaveLength(1)
})
