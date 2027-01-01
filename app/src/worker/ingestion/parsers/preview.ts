import fs from 'fs'
import path from 'path'
import ExcelJS from 'exceljs'
import { readPresentation, presentationText } from './presentation'
import mammoth from 'mammoth'
import type {
  DocumentRichPreview,
  PreviewSheetData,
  PreviewSheetMerge
} from '../../../shared/types/domain'
import { CODE_EXTENSIONS, decodeTextBufferSmart } from './index'

const MAX_BINARY_PREVIEW_BYTES = 35 * 1024 * 1024 // 35 MB
const MAX_SHEET_ROWS = 500
const MAX_SHEET_COLS = 50

function formatExcelCellValue(val: unknown): string {
  if (val === null || val === undefined) return ''
  if (val instanceof Date) {
    const y = val.getFullYear()
    const m = String(val.getMonth() + 1).padStart(2, '0')
    const d = String(val.getDate()).padStart(2, '0')
    return `${y}-${m}-${d}`
  }
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>
    if ('result' in obj) {
      return formatExcelCellValue(obj.result)
    }
    if ('richText' in obj && Array.isArray(obj.richText)) {
      return obj.richText
        .map((seg) =>
          seg && typeof seg === 'object' && 'text' in seg ? String((seg as { text: unknown }).text) : ''
        )
        .join('')
    }
    if ('text' in obj) {
      return String(obj.text ?? '')
    }
    if ('hyperlink' in obj) {
      return String(obj.text || obj.hyperlink || '')
    }
    if ('error' in obj) {
      return String(obj.error ?? '')
    }
  }
  return String(val)
}

function parseCsvLine(line: string): string[] {
  const out: string[] = []
  let cur = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"'
        i++
      } else {
        inQuotes = !inQuotes
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur)
      cur = ''
    } else {
      cur += ch
    }
  }
  out.push(cur)
  return out
}

function colRefToNumber(letters: string): number {
  let n = 0
  for (let i = 0; i < letters.length; i++) {
    n = n * 26 + (letters.charCodeAt(i) - 64)
  }
  return n
}

function parseRangeRef(range: string): PreviewSheetMerge | null {
  const m = range.match(/^([A-Z]+)(\d+):([A-Z]+)(\d+)$/i)
  if (!m) return null
  return {
    left: colRefToNumber(m[1].toUpperCase()) - 1,
    top: Number(m[2]) - 1,
    right: colRefToNumber(m[3].toUpperCase()) - 1,
    bottom: Number(m[4]) - 1
  }
}

async function buildSpreadsheetPreview(absPath: string, ext: string): Promise<DocumentRichPreview> {
  if (ext === '.csv') {
    const raw = decodeTextBufferSmart(fs.readFileSync(absPath))
    const lines = raw.split(/\r?\n/).filter((l) => l.length > 0)
    const totalRows = lines.length
    const truncatedRows = totalRows > MAX_SHEET_ROWS
    const rows = lines.slice(0, MAX_SHEET_ROWS).map((l) => parseCsvLine(l).slice(0, MAX_SHEET_COLS))
    const totalCols = rows.reduce((m, r) => Math.max(m, r.length), 0)
    return {
      kind: 'spreadsheet',
      sheets: [
        {
          name: path.basename(absPath),
          rows,
          totalRows,
          totalCols,
          truncatedRows,
          merges: []
        }
      ]
    }
  }

  if (ext === '.xls') {
    return {
      kind: 'fallback',
      reason: '旧版二进制 .xls 格式不支持内置表格渲染，请切换「切片与检索」或点击「打开本地原文件」查看。'
    }
  }

  const wb = new ExcelJS.Workbook()
  await wb.xlsx.readFile(absPath)
  const sheets: PreviewSheetData[] = []

  wb.eachSheet((sheet) => {
    const rawRowCount = sheet.rowCount || 0
    const rawColCount = Math.min(sheet.columnCount || 0, MAX_SHEET_COLS)
    const maxRowToRead = Math.min(rawRowCount, MAX_SHEET_ROWS)
    const rows: string[][] = []
    let maxNonEmptyCol = 0

    for (let r = 1; r <= maxRowToRead; r++) {
      const row = sheet.getRow(r)
      const vals: string[] = []
      const colLimit = Math.max(rawColCount, Math.min(row.cellCount || 0, MAX_SHEET_COLS))
      for (let c = 1; c <= colLimit; c++) {
        const txt = formatExcelCellValue(row.getCell(c).value)
        vals.push(txt)
        if (txt.trim().length > 0 && c > maxNonEmptyCol) {
          maxNonEmptyCol = c
        }
      }
      rows.push(vals)
    }

    const totalCols = Math.max(1, maxNonEmptyCol)
    const normalizedRows = rows.map((r) => {
      if (r.length >= totalCols) return r.slice(0, totalCols)
      return [...r, ...new Array<string>(totalCols - r.length).fill('')]
    })

    const merges: PreviewSheetMerge[] = []
    const modelMerges = (sheet.model as { merges?: string[] } | undefined)?.merges || []
    for (const ref of modelMerges) {
      const parsed = parseRangeRef(ref)
      if (parsed && parsed.top < MAX_SHEET_ROWS && parsed.left < totalCols) {
        merges.push({
          top: parsed.top,
          left: parsed.left,
          bottom: Math.min(parsed.bottom, MAX_SHEET_ROWS - 1),
          right: Math.min(parsed.right, totalCols - 1)
        })
      }
    }

    sheets.push({
      name: sheet.name,
      rows: normalizedRows,
      totalRows: rawRowCount,
      totalCols,
      truncatedRows: rawRowCount > MAX_SHEET_ROWS,
      merges
    })
  })

  return { kind: 'spreadsheet', sheets }
}

/**
 * Lightweight row reader for consumers that only need cell text (plan-task
 * extraction). Reuses the spreadsheet preview's ExcelJS / CSV decoding.
 */
export async function readSpreadsheetRows(
  absPath: string,
  ext: string,
  maxRows = 120,
  maxCols = 30
): Promise<Array<{ name: string; rows: string[][]; totalRows: number }>> {
  if (ext === '.csv') {
    const raw = decodeTextBufferSmart(fs.readFileSync(absPath))
    const lines = raw.split(/\r?\n/).filter((l) => l.length > 0)
    return [
      {
        name: path.basename(absPath),
        rows: lines.slice(0, maxRows).map((l) => parseCsvLine(l).slice(0, maxCols)),
        totalRows: lines.length
      }
    ]
  }
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.readFile(absPath)
  const sheets: Array<{ name: string; rows: string[][]; totalRows: number }> = []
  wb.eachSheet((sheet) => {
    const rows: string[][] = []
    const rowCount = Math.min(sheet.rowCount || 0, maxRows)
    for (let r = 1; r <= rowCount; r++) {
      const row = sheet.getRow(r)
      const vals: string[] = []
      const colLimit = Math.max(Math.min(sheet.columnCount || 0, maxCols), Math.min(row.cellCount || 0, maxCols))
      for (let c = 1; c <= colLimit; c++) vals.push(formatExcelCellValue(row.getCell(c).value))
      rows.push(vals)
    }
    sheets.push({ name: sheet.name, rows, totalRows: sheet.rowCount || 0 })
  })
  return sheets
}

export async function buildDocumentRichPreview(
  absPath: string,
  indexed: { originAnchor: string; content: string }[] = []
): Promise<DocumentRichPreview> {  if (!absPath || !fs.existsSync(absPath)) {
    return {
      kind: 'fallback',
      reason: '原文件已移动或删除，当前仅展示已索引的文本切片。'
    }
  }

  const stat = fs.statSync(absPath)
  const ext = path.extname(absPath).toLowerCase()

  try {
    if (ext === '.docx') {
      if (stat.size > MAX_BINARY_PREVIEW_BYTES) {
        return {
          kind: 'fallback',
          reason: `文档体积超过 ${Math.round(MAX_BINARY_PREVIEW_BYTES / 1024 / 1024)}MB，已自动降级为文本切片预览。`
        }
      }
      const buf = fs.readFileSync(absPath)
      let fallbackHtml: string | undefined
      try {
        const res = await mammoth.convertToHtml({ buffer: buf })
        fallbackHtml = res.value
      } catch {
        // docx-preview still handles primary rendering
      }
      return {
        kind: 'docx',
        binaryBase64: buf.toString('base64'),
        fallbackHtml
      }
    }

    if (ext === '.pdf') {
      if (stat.size > MAX_BINARY_PREVIEW_BYTES) {
        return {
          kind: 'fallback',
          reason: `PDF 体积超过 ${Math.round(MAX_BINARY_PREVIEW_BYTES / 1024 / 1024)}MB，请点击「打开本地原文件」查看。`
        }
      }
      const buf = fs.readFileSync(absPath)
      return {
        kind: 'pdf',
        binaryBase64: buf.toString('base64')
      }
    }

    if (ext === '.xlsx' || ext === '.xls' || ext === '.csv') {
      return await buildSpreadsheetPreview(absPath, ext)
    }

    if (ext === '.pptx' || ext === '.ppt') {
      const { slides } = await readPresentation(absPath)
      // Opening a preview never invokes OCR. Reuse only indexed text matching this visible page.
      for (const chunk of indexed) {
        const page = Number(chunk.originAnchor.match(/^P(\d+)\b/)?.[1])
        const slide = slides[page - 1]
        if (!slide || slide.hidden || !chunk.content.includes('【图片 OCR，待核实】')) continue
        const ocr = chunk.content.split('【讲者备注，非正式承诺】')[0].split('【图片 OCR，待核实】').slice(1).map(t => t.trim())
        if (presentationText({ ...slide, ocr }) === chunk.content) slide.ocr = ocr
      }
      return { kind: 'pptx', slides }
    }

    if (ext === '.md' || ext === '.markdown') {
      const text = decodeTextBufferSmart(fs.readFileSync(absPath))
      return { kind: 'markdown', text }
    }

    if (ext === '.html' || ext === '.htm') {
      const html = decodeTextBufferSmart(fs.readFileSync(absPath))
      return { kind: 'html', html }
    }

    if (ext === '.txt' || ext === '.log' || CODE_EXTENSIONS.has(ext)) {
      const text = decodeTextBufferSmart(fs.readFileSync(absPath))
      return {
        kind: 'code',
        text,
        language: ext.replace(/^\./, '') || 'text'
      }
    }

    return {
      kind: 'fallback',
      reason: `暂未针对 ${ext || '该格式'} 配置专用渲染器，已切换为切片视图。`
    }
  } catch (err) {
    return {
      kind: 'fallback',
      reason: `原生格式解析失败（${err instanceof Error ? err.message : String(err)}），已自动回退至文本切片视图。`
    }
  }
}
