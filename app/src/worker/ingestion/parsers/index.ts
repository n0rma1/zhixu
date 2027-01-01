import { checkpoint, interruptible } from '../abortable'
import { readPresentation, presentationText } from './presentation'
import fs from 'fs'
import path from 'path'
import ExcelJS from 'exceljs'
import mammoth from 'mammoth'
import { sha256Text } from '../../db/utils'

export interface ParsedChunk {
  originAnchor: string
  content: string
  tokenCount: number
  sha256: string
}

export interface ParsedDocument {
  chunks: ParsedChunk[]
  fullText: string
  warnings: string[]
}

export const CODE_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.py',
  '.java',
  '.go',
  '.rs',
  '.sql',
  '.json',
  '.yaml',
  '.yml',
  '.sh',
  '.c',
  '.cpp',
  '.h',
  '.cs',
  '.vue'
])

export function classifyFileCategory(ext: string): 'docx' | 'xlsx' | 'pptx' | 'pdf' | 'md' | 'txt' | 'code' | null {
  const e = ext.toLowerCase()
  if (e === '.docx') return 'docx'
  if (e === '.xlsx' || e === '.xls' || e === '.csv') return 'xlsx'
  if (e === '.pptx' || e === '.ppt') return 'pptx'
  if (e === '.pdf') return 'pdf'
  if (e === '.md' || e === '.markdown') return 'md'
  if (e === '.txt' || e === '.log') return 'txt'
  if (CODE_EXTENSIONS.has(e)) return 'code'
  return null
}

function makeChunk(originAnchor: string, content: string): ParsedChunk {
  const cleaned = content.trim()
  return {
    originAnchor,
    content: cleaned,
    tokenCount: Math.ceil(cleaned.length * 0.75),
    sha256: sha256Text(`${originAnchor}::${cleaned}`)
  }
}

async function parseDocx(filePath: string, signal?: AbortSignal): Promise<ParsedDocument> {
  const result = await interruptible(mammoth.extractRawText({ path: filePath }), signal)
  const raw = result.value || ''
  const chunks = await chunkMarkdownOrText(raw, '§', signal)
  return { chunks, fullText: raw, warnings: [] }
}

/**
 * Smartly decodes text buffers with zero external dependencies:
 * 1) UTF-8 / UTF-16LE / UTF-16BE BOM detection
 * 2) Strict UTF-8 validation (fatal: true)
 * 3) GB18030 fallback (superset of GBK / GB2312 commonly emitted by Chinese Excel .csv & Windows .txt)
 */
export function decodeTextBufferSmart(buf: Buffer): string {
  if (buf.length === 0) return ''

  // 1. BOM checks
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(buf.subarray(3))
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(buf.subarray(2))
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(buf.subarray(2))
  }

  // 2. Strict UTF-8 check
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf)
  } catch {
    // 3. GB18030 (handles GBK / GB2312 Chinese CSV & TXT files cleanly)
    try {
      return new TextDecoder('gb18030', { fatal: false }).decode(buf)
    } catch {
      return new TextDecoder('utf-8', { fatal: false }).decode(buf)
    }
  }
}

async function parseExcelOrCsv(filePath: string, ext: string, signal?: AbortSignal): Promise<ParsedDocument> {
  const wb = new ExcelJS.Workbook()
  if (ext === '.csv') {
    const raw = decodeTextBufferSmart(await fs.promises.readFile(filePath, { signal }))
    const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0)
    const header = lines[0] || ''
    const chunks: ParsedChunk[] = []
    const step = 30
    for (let i = 1; i < lines.length; i += step) {
      if (signal && (i - 1) % (step * 32) === 0) await checkpoint(signal)
      const slice = lines.slice(i, i + step)
      const content = [header, ...slice].join('\n')
      chunks.push(makeChunk(`CSV L${i + 1}-L${Math.min(lines.length, i + step)}`, content))
    }
    if (chunks.length === 0 && header) chunks.push(makeChunk('CSV L1', header))
    return { chunks, fullText: raw, warnings: [] }
  }

  await interruptible(wb.xlsx.readFile(filePath), signal)
  const chunks: ParsedChunk[] = []
  const allParts: string[] = []

  for (const sheet of wb.worksheets) {
    const rows: string[] = []
    const populated: ExcelJS.Row[] = []
    sheet.eachRow(row => { populated.push(row) })
    for (const [index, row] of populated.entries()) {
      if (signal && index % 256 === 0) await checkpoint(signal)
      const vals = (row.values as unknown[])
        .slice(1)
        .map((v) => {
          if (v === null || v === undefined) return ''
          if (typeof v === 'object' && 'result' in (v as Record<string, unknown>)) {
            return String((v as { result: unknown }).result ?? '')
          }
          if (typeof v === 'object' && 'text' in (v as Record<string, unknown>)) {
            return String((v as { text: unknown }).text ?? '')
          }
          return String(v)
        })
      if (vals.some((x) => x.trim().length > 0)) {
        rows.push(vals.join(' | '))
      }
    }
    if (rows.length === 0) continue
    const header = rows[0]
    const step = 25
    for (let i = 1; i < rows.length; i += step) {
      if (signal && (i - 1) % (step * 32) === 0) await checkpoint(signal)
      const end = Math.min(rows.length, i + step)
      const text = `表头: ${header}\n` + rows.slice(i, end).join('\n')
      chunks.push(makeChunk(`${sheet.name} L${i + 1}-L${end}`, text))
      allParts.push(text)
    }
    if (rows.length === 1) {
      chunks.push(makeChunk(`${sheet.name} L1`, header))
      allParts.push(header)
    }
  }

  return { chunks, fullText: allParts.join('\n\n'), warnings: [] }
}

async function parsePdf(filePath: string, signal?: AbortSignal): Promise<ParsedDocument> {
  let destroy: (() => void) | undefined
  const warnings: string[] = []
  try {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
    const data = new Uint8Array(await fs.promises.readFile(filePath, { signal }))
    const loadingTask = pdfjs.getDocument({ data, useSystemFonts: true })
    destroy = () => { void loadingTask.destroy().catch(() => {}) }
    signal?.addEventListener('abort', destroy, { once: true })
    const pdf = await interruptible(loadingTask.promise, signal)
    const chunks: ParsedChunk[] = []
    const pageTexts: string[] = []
    let totalEffectiveChars = 0

    for (let p = 1; p <= pdf.numPages; p++) {
      if (signal) await checkpoint(signal)
      const page = await interruptible(pdf.getPage(p), signal)
      const textContent = await interruptible(page.getTextContent(), signal)
      const pageText = textContent.items
        .map((it) => ('str' in it ? String(it.str) : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim()
      totalEffectiveChars += pageText.length
      if (pageText) {
        pageTexts.push(pageText)
        chunks.push(makeChunk(`P${p}`, pageText))
      }
    }

    if (pdf.numPages > 0 && totalEffectiveChars / pdf.numPages < 30) {
      warnings.push('scan_pdf_suspected')
    }

    return { chunks, fullText: pageTexts.join('\n\n'), warnings }
  } catch (err) {
    signal?.throwIfAborted()
    warnings.push(`pdf_parse_fallback: ${err instanceof Error ? err.message : String(err)}`)
    return { chunks: [], fullText: '', warnings }
  } finally {
    if (destroy) {
      signal?.removeEventListener('abort', destroy)
      if (!signal?.aborted) destroy()
    }
  }
}

async function chunkMarkdownOrText(raw: string, prefix: string, signal?: AbortSignal): Promise<ParsedChunk[]> {
  const lines = raw.split(/\r?\n/)
  const chunks: ParsedChunk[] = []
  let currentHeading = ''
  let length = 0
  let buf: string[] = []
  let startLine = 1

  const flush = (endLine: number) => {
    const text = buf.join('\n').trim()
    buf = []
    if (!text) return
    const anchor = currentHeading
      ? `${prefix}${currentHeading} · L${startLine}-L${endLine}`
      : `L${startLine}-L${endLine}`
    chunks.push(makeChunk(anchor, text))
  }

  for (let i = 0; i < lines.length; i++) {
    if (signal && i % 2048 === 0) await checkpoint(signal)
    const line = lines[i]
    const headingMatch = line.match(/^#{1,4}\s+(.+)/)
    if (headingMatch) {
      flush(i)
      length = line.length
      currentHeading = headingMatch[1].trim().slice(0, 40)
      startLine = i + 1
      buf.push(line)
      continue
    }
    buf.push(line)
    length += line.length
    if (length >= 1100) {
      length = 0
      flush(i + 1)
      startLine = i + 2
    }
  }
  flush(lines.length)
  return chunks
}

async function parseCodeFile(raw: string, relPath: string, signal?: AbortSignal): Promise<ParsedChunk[]> {
  const lines = raw.split(/\r?\n/)
  const chunks: ParsedChunk[] = []
  const symbolRe =
    /^(?:export\s+)?(?:async\s+)?(?:function|class|interface|type|def|func|CREATE\s+TABLE|public\s+|private\s+)/i

  let buf: string[] = []
  let startLine = 1

  const flush = (endLine: number) => {
    const text = buf.join('\n').trim()
    buf = []
    if (!text) return
    chunks.push(makeChunk(`${relPath} · L${startLine}-L${endLine}`, text))
  }

  for (let i = 0; i < lines.length; i++) {
    if (signal && i % 2048 === 0) await checkpoint(signal)
    const line = lines[i]
    if (symbolRe.test(line.trim()) && buf.length >= 12) {
      flush(i)
      startLine = i + 1
    }
    buf.push(line)
    if (buf.length >= 60) {
      flush(i + 1)
      startLine = i + 2
    }
  }
  flush(lines.length)
  return chunks
}

export async function parseLocalFile(
  absPath: string, relPath: string, options?: { pptOcr?: boolean; signal?: AbortSignal }
): Promise<ParsedDocument> {
  const signal = options?.signal
  signal?.throwIfAborted()
  try {
    return await parseFile(absPath, relPath, options?.pptOcr, signal)
  } finally {
    // Node file APIs and some libraries replace the caller's reason with their own AbortError.
    signal?.throwIfAborted()
  }
}

async function parseFile(absPath: string, relPath: string, pptOcr?: boolean, signal?: AbortSignal): Promise<ParsedDocument> {
  const ext = path.extname(absPath).toLowerCase()
  const cat = classifyFileCategory(ext)

  if (cat === 'docx') return parseDocx(absPath, signal)
  if (cat === 'xlsx') return parseExcelOrCsv(absPath, ext, signal)
  if (cat === 'pptx') {
    const { slides, warnings } = await readPresentation(absPath, pptOcr, signal)
    const chunks = slides.filter(slide => !slide.hidden).flatMap(slide => {
      const content = presentationText(slide)
      if (!content) return []
      const title = slide.title.replace(/\s+/g, ' ').slice(0, 72)
      return [makeChunk('P' + slide.index + (title ? ' · ' + title : ''), content)]
    })
    if (!chunks.length) warnings.push('没有可提取的可见文字，请检查图示或启用本地 OCR')
    return { chunks, fullText: chunks.map(c => c.content).join('\n\n'), warnings }
  }
  if (cat === 'pdf') return parsePdf(absPath, signal)
  const raw = decodeTextBufferSmart(await fs.promises.readFile(absPath, { signal }))
  const chunks = cat === 'code' ? await parseCodeFile(raw, relPath, signal) : await chunkMarkdownOrText(raw, '§', signal)
  return { chunks, fullText: raw, warnings: [] }
}
