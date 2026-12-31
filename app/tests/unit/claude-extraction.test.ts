import { Readable } from 'node:stream'
import { expect, it } from 'vitest'
import { readClaudeResult } from '../../src/worker/models/providers/ccr'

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
