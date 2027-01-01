import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ZhixuCoreService } from '../../src/worker/core-service'

let service: ZhixuCoreService
let dir: string
const decrypt = vi.fn(async () => 'not-used')

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhixu claude '))
  service = new ZhixuCoreService(dir, () => {}, async s => s, decrypt, 'test', true)
})

afterEach(() => {
  service.dispose()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  fs.rmSync(dir, { recursive: true, force: true })
})

it('preserves task routes, custom names and timeouts when reading old Claude settings', async () => {
  const settings = service.repos.settings
  const routes = settings.getTaskRoutes()
  const config = { mode: 'gateway', endpoint: 'http://127.0.0.1:3456', cliCmd: 'ccr code -p', timeoutMs: 90000 }
  for (const name of ['本地 CCR（Claude Code Router）', '本地 CCR / Claude Code CLI']) {
    settings.upsertProvider({ id: 'ccr', name, type: 'ccr', config })
    const model = service.gateway.resolveProviderForTask('extract')
    expect(model.name).toBe('本地 Claude Code CLI')
    expect(model.config).toMatchObject({ binPath: '', timeoutMs: 90000 })
    expect(model.config).not.toHaveProperty('endpoint')
    expect(model.config).not.toHaveProperty('cliCmd')
  }
  const customConfig = { ...config, cliCmd: '/my tools/claude -p' }
  const custom = settings.upsertProvider({ type: 'ccr', name: '专用 Claude', config: customConfig })
  expect(custom.name).toBe('专用 Claude')
  expect(custom.config.binPath).toBe('/my tools/claude')
  expect(settings.getTaskRoutes()).toEqual(routes)
})

it.skipIf(process.platform === 'win32')('uses claude -p for both test and generation even with a router in PATH', async () => {
  vi.stubEnv('PATH', dir + path.delimiter + process.env.PATH)
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unexpected fetch'))
  const bin = path.join(dir, 'claude')
  fs.writeFileSync(path.join(dir, 'ccr'), '#!/bin/sh\nexit 99\n', {mode:0o755})
  fs.writeFileSync(bin, `#!/bin/sh
[ "$1" = "-p" ] || exit 7
cat >/dev/null
if [ "$3" = "stream-json" ]; then
  printf '%s\\n' '{"type":"result","subtype":"success","result":"{\\"ok\\":true}"}'
else
  echo 'CLI text'
fi
`, { mode: 0o755 })
  service.repos.settings.upsertProvider({
    id: 'ccr', name: '本地 CCR', type: 'ccr', apiKeyEncrypted: 'legacy-key',
    config: { endpoint: 'http://127.0.0.1:3456/v1/messages' }
  })
  expect(service.getBootstrap().providers.find(p => p.id === 'ccr')?.detectedBinPath).toBe(bin)
  const result = await service.gateway.testConnection('ccr')
  expect(result.detail).toContain(bin)
  expect(result.ok).toBe(true)
  const res = await service.gateway.completeText({taskType:'qa',messages:[{role:'user',content:'test'}]})
  expect(res.text.trim()).toBe('CLI text')
  expect(res.providerName).toBe('本地 Claude Code CLI')
  fs.writeFileSync(bin, `#!/bin/sh
cat >/dev/null
echo '{"type":"result","subtype":"error","result":"API Error: 502 PRIVATE_DATA"}'
`)
  const failure = await service.gateway.testConnection('ccr')
  expect(failure.ok).toBe(false)
  expect(failure.detail).toContain('HTTP 502')
  expect(failure.detail).not.toContain('PRIVATE_DATA')
  fs.writeFileSync(bin, '#!/bin/sh\ncat >/dev/null\necho "API Error: 502 PRIVATE_DATA"\nexit 1\n')
  await expect(service.gateway.completeText({taskType:'qa',messages:[]})).rejects.toThrow(/^Claude Code HTTP 502$/)
  expect(fetchSpy).not.toHaveBeenCalled()
  expect(decrypt).not.toHaveBeenCalled()
})
