import { checkpoint, interruptible } from '../abortable'
import { DOMParser } from '@xmldom/xmldom'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import JSZip from 'jszip'
import type { PreviewSlideData } from '../../../shared/types/domain'

export const PPT_MAX_BYTES = 50 * 1024 * 1024
const execute = promisify(execFile)
const posix = path.posix

function localBinary(candidates: string[], name: string) {
  return candidates.find(file => fs.existsSync(file)) || name
}

async function readDeck(file: string, signal?: AbortSignal) {
  signal?.throwIfAborted()
  if ((await fs.promises.stat(file)).size > PPT_MAX_BYTES) throw new Error('演示稿超过 50 MB，拆分或压缩后重试')
  if (!/\.ppt$/i.test(file)) return fs.promises.readFile(file, { signal })
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'zhixu-ppt-'))
  try {
    const office = localBinary([
      '/Applications/LibreOffice.app/Contents/MacOS/soffice',
      'C:\\Program Files\\LibreOffice\\program\\soffice.exe'
    ], 'soffice')
    // Do not modify the original or reuse a running UI/profile.
    await fs.promises.copyFile(file, path.join(dir, 'input.ppt'))
    signal?.throwIfAborted()
    await execute(office, ['-env:UserInstallation=' + pathToFileURL(path.join(dir, 'profile')).href,
      '--headless', '--norestore', '--convert-to', 'pptx', '--outdir', dir, path.join(dir, 'input.ppt')],
    { timeout: 60000, windowsHide: true, signal })
    return await readDeck(path.join(dir, 'input.pptx'), signal)
  } catch {
    signal?.throwIfAborted()
    throw new Error('旧版 PPT 本地转换失败，请安装 LibreOffice，或先将文件另存为未加密的 PPTX')
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true })
  }
}

// The program is constant. The only argument is the path of our private temporary image.
const visionScript = String.raw`ObjC.import("Vision")
function run(argv) {
  const url = $.NSURL.fileURLWithPath(argv[0])
  const request = $.VNRecognizeTextRequest.alloc.init
  request.recognitionLevel = 0
  request.recognitionLanguages = ["zh-Hans", "en-US"]
  request.usesLanguageCorrection = true
  const handler = $.VNImageRequestHandler.alloc.initWithURLOptions(url, $.NSDictionary.dictionary)
  if (!handler.performRequestsError($.NSArray.arrayWithObject(request), null)) throw new Error("OCR unavailable")
  const observations = request.results
  const parts = []
  for (let i = 0; i < observations.count; i++) {
    const best = observations.objectAtIndex(i).topCandidates(1)
    if (best.count) parts.push(ObjC.unwrap(best.firstObject.string))
  }
  return parts.join("\n")
}`

export async function detectPptOcrSupport(sample: string): Promise<{ supported: boolean; warnings: string[] }> {
  if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(sample) || sample.length > 200_000) throw new Error('无效的检测图片')
  const warnings = new Set<string>()
  try {
    const text = await recognize(Buffer.from(sample.slice(sample.indexOf(',') + 1), 'base64'), warnings)
    return { supported: Boolean(text.trim()), warnings: [...warnings] }
  } catch {
    return { supported: false, warnings: [] }
  }
}

let ocrInstallRunning = false
export async function installPptOcr() {
  if (ocrInstallRunning) throw new Error('OCR 安装正在进行')
  if (process.platform !== 'darwin') throw new Error('请按 Tesseract 官方安装指南安装')
  const brew = ['/opt/homebrew/bin/brew', '/usr/local/bin/brew'].find(file => fs.existsSync(file))
  if (!brew) throw new Error('未找到 Homebrew，请按 Tesseract 官方安装指南安装')
  ocrInstallRunning = true
  try {
    await execute(brew, ['install', 'tesseract', 'tesseract-lang'], { timeout: 600_000, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, HOMEBREW_NO_AUTO_UPDATE: '1' } })
    return { installed: true }
  } finally { ocrInstallRunning = false }
}



async function recognize(image: Buffer, warnings: Set<string>, signal?: AbortSignal) {
  signal?.throwIfAborted()
  if (process.platform === 'darwin') {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'zhixu-ocr-'))
    try {
      const temp = path.join(dir, 'slide-image')
      await fs.promises.writeFile(temp, image, { mode: 0o600, signal })
      const { stdout } = await execute('/usr/bin/osascript', ['-l', 'JavaScript', '-e', visionScript, temp],
        { timeout: 15000, maxBuffer: 512 * 1024, signal })
      return stdout.trim()
    } catch {
      signal?.throwIfAborted()
      // Earlier macOS versions may not provide Vision text recognition. Use local Tesseract.
    } finally {
      await fs.promises.rm(dir, { recursive: true, force: true })
    }
  }

  const binary = localBinary(['/opt/homebrew/bin/tesseract', '/usr/local/bin/tesseract',
    'C:\\Program Files\\Tesseract-OCR\\tesseract.exe'], 'tesseract')
  const languages = (await execute(binary, ['--list-langs'], { timeout: 5000, windowsHide: true, signal })).stdout
  const supported = ['chi_sim','chi_tra','eng'].filter(lang => languages.split(/\s+/).includes(lang))
  if (!supported.length) throw new Error('OCR 语言包不可用')
  if (!supported.includes('chi_sim')) warnings.add('缺少 Tesseract 简体中文语言包，中文截图可能识别不全')
  const run = execute(binary, ['stdin', 'stdout', '-l', supported.join('+')],
    { timeout: 15000, maxBuffer: 512 * 1024, windowsHide: true, signal })
  run.child.stdin?.on('error', () => {}).end(image)
  return (await run).stdout.trim()
}

// Only consume internal OPC parts. Do not fetch linked workbooks, images or other external targets.
function deckReader(zip: JSZip, signal?: AbortSignal) {
  let total = 0
  async function part(name: string) {
    signal?.throwIfAborted()
    const item = zip.file(name)
    if (!item) throw new Error('演示稿内容缺失，请修复文件后重试')
    const data: Buffer[] = []
    let size = 0
    const stream = item.nodeStream()
    const pause = () => stream.pause()
    signal?.addEventListener('abort', pause, { once: true })
    const reading = new Promise<Buffer>((resolve, reject) => {
      stream.on('data', (chunk: Buffer) => {
        size += chunk.length
        total += chunk.length
        if (size > 16 * 1024 * 1024 || total > 160 * 1024 * 1024) {
          stream.pause()
          reject(new Error('演示稿解压体积过大，请拆分后重试'))
          return
        }
        data.push(chunk)
      })
      stream.on('error', reject)
      stream.on('end', () => resolve(Buffer.concat(data)))
    })
    try {
      return await interruptible(reading, signal)
    } finally {
      signal?.removeEventListener('abort', pause)
    }
  }
  async function xml(name: string) {
    const text = (await part(name)).toString('utf8')
    if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error('演示稿内含不支持的 XML 声明')
    let invalid = false
    const doc = new DOMParser({ errorHandler: () => { invalid = true } }).parseFromString(text, 'application/xml')
    if (invalid || !doc?.documentElement) throw new Error('演示稿 XML 损坏，无法解析')
    return doc
  }
  async function relations(name: string) {
    const dir = posix.dirname(name)
    const relName = posix.join(dir, '_rels', posix.basename(name) + '.rels')
    const items = new Map<string, string>()
    if (!zip.file(relName)) return items
    for (const rel of elements(await xml(relName), 'Relationship')) {
      const target = rel.getAttribute('Target') || ''
      const id = rel.getAttribute('Id')
      if (!id || !target || rel.getAttribute('TargetMode') === 'External') continue
      const key = posix.resolve('/', dir, target).slice(1)
      if (key.startsWith('ppt/') && zip.file(key)) items.set(id, key)
    }
    return items
  }
  return { part, xml, relations }
}

function elements(root: Document | Element, name: string) {
  return Array.from(root.getElementsByTagNameNS('*', name))
}

function paragraphs(node: Document | Element) {
  return elements(node, 'p').map(p => elements(p, 't').map(t => t.textContent).join('').trim()).filter(Boolean)
}

function chartData(chart: Document) {
  const result = elements(chart, 'title').flatMap(paragraphs)
  for (const series of elements(chart, 'ser')) {
    const title = elements(series, 'tx')[0]
    const name = title && (elements(title, 'v')[0]?.textContent || paragraphs(title).join(' '))
    const points = (names: string[]) => {
      const values = new Map<string, string>()
      for (const root of names.flatMap(tag => elements(series, tag))) {
        for (const pt of elements(root, 'pt')) {
          const v = elements(pt, 'v')[0]?.textContent
          if (v) values.set(pt.getAttribute('idx') || '0', v)
        }
      }
      return values
    }
    const labels = points(['cat', 'xVal'])
    const values = points(['val', 'yVal'])
    const entries = [...values].map(([idx, val]) => (labels.get(idx) || '#' + (Number(idx) + 1)) + '=' + val)
    if (entries.length) result.push([name, ...entries].filter(Boolean).join(' · '))
  }
  return result
}

export async function readPresentation(file: string, pptOcr = false, signal?: AbortSignal) {
  const buffer = await readDeck(file, signal).catch(err => {
    signal?.throwIfAborted()
    throw err
  })
  signal?.throwIfAborted()
  const zip = await interruptible(JSZip.loadAsync(buffer), signal).catch(() => {
    signal?.throwIfAborted()
    throw new Error('演示稿损坏或已加密，请另存为未加密的 PPTX 后重试')
  })
  const { part, xml, relations } = deckReader(zip, signal)
  const warnings = new Set<string>()
  const root = 'ppt/presentation.xml'
  const targets = await relations(root)
  const order = elements(await xml(root), 'sldId').map(el => targets.get(el.getAttribute('r:id') || ''))
  if (!order.length || order.length > 1500) throw new Error('演示稿无幻灯片或超过 1500 页，请检查或拆分')
  const slides: PreviewSlideData[] = []
  const images = new Map<string, string>()
  let imageCount = 0
  for (const key of order) {
    if (signal) await checkpoint(signal)
    if (!key) throw new Error('幻灯片关系缺失，请修复文件后重试')
    const index = slides.length + 1
    const doc = await xml(key)
    const rels = await relations(key)
    const hidden = /^(0|false|off)$/i.test(doc.documentElement.getAttribute('show') || '')
    const shapes = elements(doc, 'sp').filter(s => !/^(dt|ftr|sldNum|hdr)$/.test(elements(s, 'ph')[0]?.getAttribute('type') || ''))
    const titleShape = shapes.find(s => /^(title|ctrTitle)$/.test(elements(s, 'ph')[0]?.getAttribute('type') || ''))
    const lines = shapes.filter(s => s !== titleShape).flatMap(paragraphs)
    const title = (titleShape && paragraphs(titleShape).join(' ')) || lines.shift() || ''
    const tables = elements(doc, 'tbl').map(table => elements(table, 'tr').map(row =>
      elements(row, 'tc').map(cell => paragraphs(cell).join(' '))))
    const charts: string[] = []
    for (const chart of elements(doc, 'chart')) {
      const target = rels.get(chart.getAttribute('r:id') || '')
      const data = target ? chartData(await xml(target)) : []
      if (!data.length) warnings.add('部分图表缺少内嵌数据，请查看原稿')
      charts.push(...data)
    }
    for (const diagram of elements(doc, 'relIds')) {
      const target = rels.get(diagram.getAttribute('r:dm') || '')
      if (target) lines.push(...paragraphs(await xml(target)))
    }
    const notesKey = [...rels.values()].find(p => p.startsWith('ppt/notesSlides/'))
    let notes = ''
    if (notesKey) {
      const notesXml = await xml(notesKey)
      notes = elements(notesXml, 'sp').filter(s =>
        !/^(dt|ftr|sldNum|hdr|sldImg)$/.test(elements(s, 'ph')[0]?.getAttribute('type') || '')
      ).flatMap(paragraphs).filter(s => !/^<(?:number|date|footer)>$/i.test(s)).join('\n')
    }
    const ocr: string[] = []
    if (!hidden) for (const blip of elements(doc, 'blip')) {
      const target = rels.get(blip.getAttribute('r:embed') || '')
      if (!target || !/\.(png|jpe?g|tiff?|bmp)$/i.test(target)) {
        warnings.add('外链或矢量图片请查看原稿')
        continue
      }
      if (!pptOcr) {
        warnings.add('含图片，可启用本地 OCR 补扫')
        continue
      }
      if (!images.has(target)) {
        if (++imageCount > 60) {
          warnings.add('单稿最多识别 60 张不同图片，其余请拆分后重试')
          break
        }
        try {
          images.set(target, await recognize(await part(target), warnings, signal))
        } catch {
          signal?.throwIfAborted()
          images.set(target, '')
          warnings.add('图片识别失败，请检查本地 Tesseract 和语言包')
        }
      }
      const text = images.get(target)
      if (text && !ocr.includes(text)) ocr.push(text)
    }
    slides.push({ index, title, paragraphs: lines, tables, notes, hidden, charts, ocr })
  }
  signal?.throwIfAborted()
  const hiddenCount = slides.filter(s => s.hidden).length
  if (hiddenCount) warnings.add('已排除 ' + hiddenCount + ' 张隐藏页')
  return { slides, warnings: [...warnings] }
}

export function presentationText(slide: PreviewSlideData) {
  return [slide.title, ...slide.paragraphs,
    ...slide.tables.map(table => '【表格】\n' + table.map(row => row.join(' | ')).join('\n')),
    ...(slide.charts || []).map(line => '【图表缓存】' + line),
    ...(slide.ocr || []).map(line => '【图片 OCR，待核实】' + line),
    slide.notes && '【讲者备注，非正式承诺】' + slide.notes
  ].filter(Boolean).join('\n').trim()
}
