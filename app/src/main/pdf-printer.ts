import fs from 'fs'
import path from 'path'
import { BrowserWindow } from 'electron'

/**
 * Uses a hidden Chromium BrowserWindow + webContents.printToPDF() to export crisp,
 * vector-selectable Chinese PDFs with zero external Office/LibreOffice dependencies (Redline R1).
 */
export async function renderHtmlToPdfFile(
  html: string,
  targetPdfPath: string,
  landscape = false
): Promise<string> {
  fs.mkdirSync(path.dirname(targetPdfPath), { recursive: true })
  const win = new BrowserWindow({
    show: false,
    width: landscape ? 1120 : 800,
    height: 900,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    const pdfBuf = await win.webContents.printToPDF({
      printBackground: true,
      landscape,
      pageSize: 'A4',
      margins: { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 }
    })
    fs.writeFileSync(targetPdfPath, pdfBuf)
    return targetPdfPath
  } finally {
    win.destroy()
  }
}
