import { contextBridge, ipcRenderer } from 'electron'
import { IPC_CHANNELS, IPC_EVENTS } from '../shared/ipc/channels'
import type { IpcResult } from '../shared/ipc/channels'

const ALLOWED_CHANNELS = new Set<string>(Object.values(IPC_CHANNELS))
const ALLOWED_EVENTS = new Set<string>(Object.values(IPC_EVENTS))

const zhixuApi = {
  invoke<T = unknown>(channel: string, payload?: unknown): Promise<IpcResult<T>> {
    if (!ALLOWED_CHANNELS.has(channel)) {
      return Promise.resolve({
        ok: false,
        code: 'VALIDATION_ERROR',
        message: `未授权的 IPC 信道: ${channel}`
      })
    }
    return ipcRenderer.invoke(channel, payload)
  },

  on(eventName: string, handler: (payload: unknown) => void): () => void {
    if (!ALLOWED_EVENTS.has(eventName)) {
      return () => {}
    }
    const listener = (_event: Electron.IpcRendererEvent, data: unknown) => handler(data)
    ipcRenderer.on(eventName, listener)
    return () => ipcRenderer.removeListener(eventName, listener)
  }
}

contextBridge.exposeInMainWorld('zhixu', zhixuApi)
