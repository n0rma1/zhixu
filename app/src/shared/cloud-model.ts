import type { ModelProvider, ProviderType } from './types/domain'

export const cloudProtocols = {
  openai: 'OpenAI 兼容 API',
  anthropic: 'Anthropic 兼容 API',
  gemini: 'Google Gemini API'
}
export type CloudProtocol = keyof typeof cloudProtocols
export function isCloudProtocol(type: ProviderType): type is CloudProtocol {
  return type === 'openai' || type === 'anthropic' || type === 'gemini'
}

export function baseUrl(value: unknown) {
  return typeof value === 'string' ? value.trim().replace(/\/+$/, '') : ''
}

export function cloudConfigIssue(endpoint: string, model: string): string | undefined {
  try {
    const url = new URL(endpoint)
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password ||
        /[?#\s]/.test(endpoint)) return '请填写不含凭据、查询参数或空格的 HTTP(S) Base URL'
  } catch {
    return '请填写完整的 API Base URL，包含 https:// 或 http://'
  }
  if (!model.trim()) return '请填写服务商提供的模型 ID'
}

export function canReuseKey(previous: ModelProvider | null | undefined, type: ProviderType, endpoint: string) {
  return !!previous?.hasApiKey && previous.type === type && baseUrl(previous.config.endpoint) === baseUrl(endpoint)
}
