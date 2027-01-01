import type { ProviderType, TaskRouteType } from '../../shared/types/domain'

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface ModelRequest {
  taskType: Exclude<TaskRouteType, 'embedding'>
  messages: ChatMessage[]
  temperature?: number
  maxTokens?: number
  jsonMode?: boolean
  maxServerRetries?: number
  signal?: AbortSignal
  projectId?: string
  providerIdOverride?: string
}

export interface ModelStreamChunk {
  type: 'text' | 'thinking' | 'progress' | 'done'
  delta?: string
  usage?: { inputTokens: number; outputTokens: number }
}

export interface ProviderHealthResult {
  ok: boolean
  latencyMs: number
  detail: string
}

export interface ModelProviderAdapter {
  readonly id: string
  readonly name: string
  readonly type: ProviderType
  readonly maskEnabled: boolean
  streamChat(req: ModelRequest): AsyncIterable<ModelStreamChunk>
  healthCheck(): Promise<ProviderHealthResult>
}
