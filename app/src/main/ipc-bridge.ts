import path from 'path'
import {
  BrowserWindow,
  MessageChannelMain,
  app,
  dialog,
  ipcMain,
  shell,
  utilityProcess,
  type UtilityProcess
} from 'electron'
import { IPC_CHANNELS, type IpcResult } from '../shared/ipc/channels'
import { renderHtmlToPdfFile } from './pdf-printer'
import { decryptApiKey, encryptApiKey } from './safe-storage'

interface PendingRpc {
  resolve: (res: IpcResult<unknown>) => void
}

export class WorkerBridge {
  private worker: UtilityProcess | null = null
  private port: Electron.MessagePortMain | null = null
  private pending = new Map<string, PendingRpc>()
  private seq = 0
  private readyPromise: Promise<void> | null = null
  // Mounted source roots reachable by the docasset:// protocol. The main
  // process has no DB access, so this list mirrors the worker's sources.
  private assetRootsCache: string[] = []

  constructor(
    private readonly getMainWindow: () => BrowserWindow | null,
    private readonly dataDir: string
  ) {}

  assetRoots(): string[] {
    return this.assetRootsCache
  }

  async refreshAssetRoots(): Promise<void> {
    try {
      const res = await this.invokeWorker(IPC_CHANNELS.SOURCE_LIST, {})
      if (res.ok) {
        const sources = (res.data as Array<{ rootPath?: string }>) || []
        this.assetRootsCache = sources.map((s) => String(s.rootPath || '')).filter(Boolean)
      }
    } catch {
      // Keep the previous roots; a transient worker hiccup must not open paths.
    }
  }

  start(): Promise<void> {
    if (this.readyPromise) return this.readyPromise

    this.readyPromise = new Promise<void>((resolve) => {
      const workerScript = path.join(__dirname, 'worker.js')
      this.worker = utilityProcess.fork(workerScript, [], {
        serviceName: 'zhixu-core-worker'
      })

      const { port1, port2 } = new MessageChannelMain()
      this.port = port1

      port1.on('message', (evt) => {
        const msg = evt.data as Record<string, unknown>
        if (msg.type === 'ready') {
          resolve()
          return
        }

        if (msg.type === 'secret-req') {
          const op = msg.op as 'encrypt' | 'decrypt'
          const rawVal = String(msg.value || '')
          const result = op === 'encrypt' ? encryptApiKey(rawVal) : decryptApiKey(rawVal)
          port1.postMessage({
            type: 'secret-reply',
            secretReqId: msg.secretReqId,
            value: result
          })
          return
        }

        if (msg.type === 'event') {
          const win = this.getMainWindow()
          if (win && !win.isDestroyed()) {
            win.webContents.send(String(msg.eventName), msg.payload)
          }
          return
        }

        if (msg.type === 'rpc-reply') {
          const reqId = String(msg.reqId)
          const p = this.pending.get(reqId)
          if (p) {
            this.pending.delete(reqId)
            if (msg.ok) {
              p.resolve({ ok: true, data: msg.data })
            } else {
              p.resolve({
                ok: false,
                code: (msg.code as never) || 'INTERNAL_ERROR',
                message: String(msg.message || '执行失败')
              })
            }
          }
        }
      })

      port1.start()
      this.worker.postMessage(
        {
          type: 'init',
          dataDir: this.dataDir,
          appVersion: app.getVersion() || '0.2.0'
        },
        [port2]
      )
    })

    return this.readyPromise
  }

  async invokeWorker(channel: string, payload: unknown): Promise<IpcResult<unknown>> {
    await this.start()
    return new Promise((resolve) => {
      const reqId = `rpc_${++this.seq}`
      this.pending.set(reqId, { resolve })
      this.port?.postMessage({ type: 'rpc', reqId, channel, payload })
    })
  }

  stop(): void {
    this.port?.close()
    this.worker?.kill()
    this.worker = null
    this.port = null
    this.readyPromise = null
  }

  registerIpcHandlers(): void {
    // Main-only native OS dialogs & external shell
    ipcMain.handle(IPC_CHANNELS.APP_PICK_DIRECTORY, async () => {
      const win = this.getMainWindow()
      const res = win
        ? await dialog.showOpenDialog(win, {
            properties: ['openDirectory', 'createDirectory'],
            title: '选择本地文件夹资料源'
          })
        : await dialog.showOpenDialog({
            properties: ['openDirectory', 'createDirectory'],
            title: '选择本地文件夹资料源'
          })
      if (res.canceled || res.filePaths.length === 0) {
        return { ok: true, data: { canceled: true, path: null } }
      }
      return { ok: true, data: { canceled: false, path: res.filePaths[0] } }
    })

    ipcMain.handle(IPC_CHANNELS.APP_PICK_FILE, async (_evt, opts?: { filters?: Electron.FileFilter[] }) => {
      const win = this.getMainWindow()
      const fileOpts = {
        properties: ['openFile' as const],
        title: '选择本地文件',
        filters: opts?.filters || [
          { name: '通用文档样例', extensions: ['docx', 'xlsx', 'xls', 'csv', 'pdf', 'md', 'txt', 'pptx'] }
        ]
      }
      const res = win
        ? await dialog.showOpenDialog(win, fileOpts)
        : await dialog.showOpenDialog(fileOpts)
      if (res.canceled || res.filePaths.length === 0) {
        return { ok: true, data: { canceled: true, path: null } }
      }
      return { ok: true, data: { canceled: false, path: res.filePaths[0] } }
    })

    ipcMain.handle(IPC_CHANNELS.APP_OPEN_EXTERNAL_PATH, async (_evt, payload?: { filePath?: string }) => {
      const fp = payload?.filePath
      if (!fp) return { ok: false, code: 'VALIDATION_ERROR', message: '文件路径为空' }
      shell.showItemInFolder(fp)
      return { ok: true, data: { opened: true } }
    })

    // Forward all Worker channels, with PDF printToPDF interception
    const allChannels = Object.values(IPC_CHANNELS).filter(
      (c) =>
        c !== IPC_CHANNELS.APP_PICK_DIRECTORY &&
        c !== IPC_CHANNELS.APP_PICK_FILE &&
        c !== IPC_CHANNELS.APP_OPEN_EXTERNAL_PATH
    )

    for (const channel of allChannels) {
      ipcMain.handle(channel, async (_evt, payload) => {
        const res = await this.invokeWorker(channel, payload)
        if (
          channel === IPC_CHANNELS.SOURCE_CREATE ||
          channel === IPC_CHANNELS.SOURCE_REMOVE ||
          channel === IPC_CHANNELS.SOURCE_ARCHIVE
        ) {
          void this.refreshAssetRoots()
        }
        if (
          res.ok &&
          (channel === IPC_CHANNELS.EXPORT_DELIVERABLE || channel === IPC_CHANNELS.EXPORT_PLAN_TASKS)
        ) {
          const data = res.data as { format?: string; pdfHtml?: string; suggestedFileName?: string; filePath?: string }
          if (data.format === 'pdf' && data.pdfHtml) {
            const targetPath = path.join(
              this.dataDir,
              'exports',
              data.suggestedFileName || `export_${Date.now()}.pdf`
            )
            const landscape = Boolean((payload as Record<string, unknown>)?.landscape)
            const saved = await renderHtmlToPdfFile(data.pdfHtml, targetPath, landscape)
            return {
              ok: true,
              data: { filePath: saved, format: 'pdf', suggestedFileName: data.suggestedFileName }
            }
          }
        }
        return res
      })
    }
  }
}
