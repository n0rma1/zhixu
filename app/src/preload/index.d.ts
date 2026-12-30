import type { IpcResult } from '../shared/ipc/channels'

export interface ZhixuBridge {
  invoke<T = unknown>(channel: string, payload?: unknown): Promise<IpcResult<T>>
  on(eventName: string, handler: (payload: unknown) => void): () => void
}

declare global {
  interface Window {
    zhixu: ZhixuBridge
  }
}
