import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { IPC_CHANNELS as IPC } from '../../src/shared/ipc/channels'
import type { ModelProvider } from '../../src/shared/types/domain'
import { ZhixuCoreService } from '../../src/worker/core-service'
import { runMigrations } from '../../src/worker/db/connection'

let service: ZhixuCoreService
const encrypt = vi.fn(async (key: string) => 'cipher:' + key.length)
const apiKey = 'test-synthetic-key'
const config = { endpoint: 'https://custom.example/v1/', model: 'custom-model-v7' }
const input = { name: '我的模型', type: 'openai', config, apiKey }
const save = (p: unknown) => service.handleRpc(IPC.MODEL_UPSERT_PROVIDER, p) as Promise<ModelProvider>
beforeEach(() => {
  service = new ZhixuCoreService('/tmp', () => {}, encrypt, async () => apiKey, 'test', true)
})
afterEach(() => {
  service.dispose()
  vi.restoreAllMocks()
})

it('saves independent endpoints and encrypted keys without changing routes or exposing secrets', async () => {
  const routes = service.repos.settings.getTaskRoutes()
  const first = await save(input)
  const second = await save({ ...input, name: '另一个模型', config: { ...config, model: 'other' } })
  expect(first.id).not.toBe(second.id)
  expect(first).toMatchObject({ hasApiKey: true, maskEnabled: true, isDefault: false })
  expect(service.repos.settings.getTaskRoutes()).toEqual(routes)
  expect(JSON.stringify(service.getBootstrap())).not.toContain(apiKey)
  expect(service.repos.settings.getProviderEncryptedKey(first.id)).toBe('cipher:' + apiKey.length)
  const edited = await save({ ...input, id: first.id, name: '新名字', apiKey: '', config: { ...config, model: 'v8' } })
  expect(edited.config.model).toBe('v8')
  expect(edited.hasApiKey).toBe(true)
  await expect(save({ ...input, id: first.id, type: 'gemini', apiKey: '' })).rejects.toThrow('重新填写')
  const change = { ...input, id: first.id, config: { ...config, endpoint: 'https://other.example' } }
  await expect(save({ ...change, apiKey: '' })).rejects.toThrow('重新填写')
  await save({ ...change, apiKey: 'new' })
  expect(service.repos.settings.getProviderEncryptedKey(first.id)).toBe('cipher:3')
  expect(service.repos.settings.getProviderEncryptedKey(second.id)).toBe('cipher:' + apiKey.length)
})

it('rejects incomplete API configuration and fails closed if secure storage is unavailable', async () => {
  await expect(save({ ...input, apiKey: '' })).rejects.toThrow('API Key')
  for (const endpoint of ['', 'invalid', 'https://user:secret@host', 'https://host?key=secret']) {
    await expect(save({ ...input, config: { ...config, endpoint } })).rejects.toThrow('Base URL')
  }
  await expect(save({ ...input, config: { ...config, model: ' ' } })).rejects.toThrow('模型 ID')
  encrypt.mockResolvedValueOnce('')
  await expect(save(input)).rejects.toThrow('未保存')
  expect(service.getBootstrap().providers).toHaveLength(3)
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('unexpected request'))
  const incomplete = service.repos.settings.upsertProvider({
    type: 'openai', name: '旧配置', config: { endpoint: config.endpoint }, apiKeyEncrypted: 'cipher'
  })
  await expect(service.gateway.completeText({ taskType: 'qa', messages: [], providerIdOverride: incomplete.id }))
    .rejects.toThrow('模型 ID')
  expect(fetchSpy).not.toHaveBeenCalled()
})

it.each(['openai', 'anthropic', 'gemini'])('tests and calls the configured %s model through its own endpoint', async type => {
  const endpoint = 'https://example.test/private' + (type === 'openai' ? '/v1/' : '')
  const model = await save({ ...input, type, config: { endpoint, model: config.model } })
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    if (type === 'gemini') return Response.json({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] })
    const event = type === 'openai' ? { choices: [{ delta: { content: 'OK' } }] }
      : { type: 'content_block_delta', delta: { text: 'OK' } }
    return new Response('data: ' + JSON.stringify(event) + '\n\n')
  })
  expect((await service.gateway.testConnection(model.id)).ok).toBe(true)
  await service.handleRpc(IPC.MODEL_SET_TASK_ROUTE, { taskType: 'qa', providerId: model.id })
  expect(await service.gateway.completeText({ taskType: 'qa', messages: [{role:'user',content:'sample'}] }))
    .toMatchObject({ text:'OK', providerName: input.name })
  expect(fetchSpy).toHaveBeenCalledTimes(2)
  for (const [url, options] of fetchSpy.mock.calls) {
    expect(String(url)).not.toContain(apiKey)
    expect(String(url)).toBe('https://example.test/private' + (type === 'openai' ? '/v1/chat/completions'
      : type === 'anthropic' ? '/v1/messages' : '/v1beta/models/custom-model-v7:generateContent'))
    expect(options?.redirect).toBe('error')
    const headers = new Headers(options?.headers)
    if (type === 'openai') expect(headers.get('Authorization')).toBe('Bearer ' + apiKey)
    else expect(headers.get(type === 'gemini' ? 'x-goog-api-key' : 'x-api-key')).toBe(apiKey)
    if (type !== 'gemini') expect(JSON.parse(String(options?.body)).model).toBe(config.model)
  }
  fetchSpy.mockRejectedValueOnce(new Error('HTTP 401 ' + apiKey))
  const fail = await service.gateway.testConnection(model.id)
  expect(fail.ok).toBe(false)
  expect(fail.detail).not.toContain(apiKey)
})

it.each(['factory', 'configured', 'edited', 'routed'])('upgrades only untouched legacy sample (%s)', variant => {
  const db = service.dbCtx.db
  const legacy = service.repos.settings.upsertProvider({
    id: 'cloud_ds', name: 'DeepSeek-V3（云端 OpenAI 兼容）', type: 'openai', maskEnabled: true,
    config: {
      endpoint: 'https://api.deepseek.com/v1', model: variant === 'edited' ? 'mine' : 'deepseek-chat',
      timeoutMs: 120000, maxConcurrency: 4,
      desc: '云端配置示例：API Key 存入系统密钥链，发送前自动经脱敏网关替换敏感实体。'
    },
    apiKeyEncrypted: variant === 'configured' ? 'cipher' : null
  })
  service.repos.settings.setTaskRoute('template', legacy.id)
  if (variant === 'routed') service.repos.settings.setTaskRoute('qa', legacy.id)
  db.exec('DELETE FROM schema_migrations WHERE version=7')
  runMigrations(db)
  runMigrations(db)
  expect(service.repos.settings.getProvider(legacy.id)).toEqual(variant === 'factory' ? null : legacy)
  expect(service.gateway.resolveProviderForTask('template').id).toBe(variant === 'factory' ? 'ccr' : legacy.id)
  expect(db.pragma('foreign_key_check')).toEqual([])
})
