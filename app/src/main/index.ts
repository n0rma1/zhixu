import fs from 'fs'
import path from 'path'
import { BrowserWindow, Menu, app, globalShortcut, net, protocol } from 'electron'
import { pathToFileURL } from 'url'
import { IPC_EVENTS } from '../shared/ipc/channels'
import { resolveDocAssetRequest } from './doc-asset'
import { WorkerBridge } from './ipc-bridge'

const APP_DISPLAY_NAME = '知序'
// Preserve existing local workspace directory (~/Library/Application Support/zhixu-desktop)
// before setting the localized display name so user data never moves.
app.setPath('userData', path.join(app.getPath('appData'), 'zhixu-desktop'))
app.setName(APP_DISPLAY_NAME)

// Local document assets (markdown illustrations, pptx bytes) are served to the
// sandboxed renderer through this standard scheme. Must run before app ready.
protocol.registerSchemesAsPrivileged([
  { scheme: 'docasset', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }
])

let mainWindow: BrowserWindow | null = null
let bridge: WorkerBridge | null = null

function resolveAppIconPath(): string | undefined {
  const candidates = [
    path.join(app.getAppPath(), 'resources/icons/icon.png'),
    path.join(process.resourcesPath || '', 'icons/icon.png'),
    path.join(__dirname, '../../resources/icons/icon.png')
  ]
  return candidates.find((p) => fs.existsSync(p))
}

function createMainWindow(): BrowserWindow {
  const isMac = process.platform === 'darwin'
  const iconPath = resolveAppIconPath()
  const win = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 1024,
    minHeight: 680,
    title: '知序 · 个人产品工作台',
    icon: iconPath,
    backgroundColor: '#f4f6fb',
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    trafficLightPosition: isMac ? { x: 14, y: 14 } : undefined,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    win.loadFile(path.join(__dirname, '../renderer/index.html'))
  }

  win.on('closed', () => {
    mainWindow = null
  })

  return win
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  app.whenReady().then(async () => {
    if (process.platform === 'darwin') {
      app.setAboutPanelOptions({
        applicationName: APP_DISPLAY_NAME,
        applicationVersion: app.getVersion()
      })
      Menu.setApplicationMenu(
        Menu.buildFromTemplate([
          {
            label: APP_DISPLAY_NAME,
            submenu: [
              { label: `关于${APP_DISPLAY_NAME}`, role: 'about' },
              { type: 'separator' },
              { label: `隐藏${APP_DISPLAY_NAME}`, role: 'hide' },
              { label: '隐藏其他', role: 'hideOthers' },
              { label: '显示全部', role: 'unhide' },
              { type: 'separator' },
              { label: `退出${APP_DISPLAY_NAME}`, role: 'quit' }
            ]
          },
          {
            label: '编辑',
            submenu: [
              { label: '撤销', role: 'undo' },
              { label: '重做', role: 'redo' },
              { type: 'separator' },
              { label: '剪切', role: 'cut' },
              { label: '复制', role: 'copy' },
              { label: '粘贴', role: 'paste' },
              { label: '全选', role: 'selectAll' }
            ]
          },
          {
            label: '视图',
            submenu: [
              { label: '重新加载', role: 'reload' },
              { label: '强制重新加载', role: 'forceReload' },
              { label: '开发者工具', role: 'toggleDevTools' },
              { type: 'separator' },
              { label: '重置缩放', role: 'resetZoom' },
              { label: '放大', role: 'zoomIn' },
              { label: '缩小', role: 'zoomOut' },
              { type: 'separator' },
              { label: '切换全屏', role: 'togglefullscreen' }
            ]
          },
          {
            label: '窗口',
            submenu: [
              { label: '最小化', role: 'minimize' },
              { label: '缩放', role: 'zoom' },
              { label: '关闭窗口', role: 'close' }
            ]
          }
        ])
      )
    }

    const dataDir = path.join(app.getPath('userData'), 'ZhixuWorkspace')
    const bridgeInstance = new WorkerBridge(() => mainWindow, dataDir)
    bridge = bridgeInstance
    bridgeInstance.registerIpcHandlers()
    await bridgeInstance.start()
    await bridgeInstance.refreshAssetRoots()

    protocol.handle('docasset', async (request) => {
      const res = resolveDocAssetRequest(request.url, bridgeInstance.assetRoots())
      if (!res.ok) return new Response(res.reason, { status: res.status })
      try {
        const fileRes = await net.fetch(pathToFileURL(res.absPath).toString())
        if (!fileRes.ok) return new Response('文件不存在', { status: 404 })
        return new Response(fileRes.body, {
          headers: { 'Content-Type': res.mime, 'Cache-Control': 'no-store' }
        })
      } catch {
        return new Response('文件读取失败', { status: 404 })
      }
    })

    mainWindow = createMainWindow()
    if (process.platform === 'darwin' && app.dock) {
      const iconPath = resolveAppIconPath()
      if (iconPath) app.dock.setIcon(iconPath)
    }

    // Global shortcut Cmd/Ctrl + Shift + K to summon AI Assistant
    globalShortcut.register('CommandOrControl+Shift+K', () => {
      if (!mainWindow) return
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.show()
      mainWindow.focus()
      mainWindow.webContents.send(IPC_EVENTS.APP_SHORTCUT_TRIGGERED, { action: 'toggleDrawer' })
    })

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        mainWindow = createMainWindow()
      }
    })
  })

  app.on('will-quit', () => {
    globalShortcut.unregisterAll()
    bridge?.stop()
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit()
    }
  })
}
