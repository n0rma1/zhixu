import fs from 'fs'
import path from 'path'
import {
  AlignmentType,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType
} from 'docx'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import type {
  Deliverable,
  EstimateRow,
  ExportFormat,
  PlanTask,
  Project
} from '../../shared/types/domain'
import { compileSlidesToPptxBuffer, renderSlideSvg } from '../skills/ppt-master'

export interface ExportResult {
  filePath?: string
  format: ExportFormat
  pdfHtml?: string
  suggestedFileName: string
}

function sanitizeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim()
}

function escHtml(s: string): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] || c
  )
}

export function buildDeliverableMarkdown(
  d: Deliverable,
  opts: { includeRefs?: boolean; includeMeta?: boolean; plain?: boolean } = {}
): string {
  const plain = Boolean(opts.plain)
  const lines: string[] = []
  lines.push(`${plain ? '' : '# '}${d.title}`)
  if (opts.includeMeta !== false) {
    lines.push(`版本：V${d.currentVersionNum} | 状态：${d.status} | 生成引擎：${d.modelUsed}`)
  }
  lines.push('')

  if (d.mode === 'table' && d.content.tableMeta?.type === 'estimate') {
    const rows = (d.content.rows || []) as EstimateRow[]
    const riskPct = Number(d.content.tableMeta.riskPct ?? 15)
    let sumDays = 0
    let sumCost = 0
    lines.push(
      plain
        ? '工作项 | 类型 | 顾问/产品 | 研发 | 测试 | 小计人日 | 单价 | 估算费用 | 假设说明'
        : '| 工作项 | 类型 | 顾问/产品 | 研发 | 测试 | 小计人日 | 单价 | 估算费用 | 假设说明 |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- |'
    )
    for (const r of rows) {
      const days = Number(r.pm || 0) + Number(r.dev || 0) + Number(r.qa || 0)
      const cost = days * Number(r.price || 0)
      sumDays += days
      sumCost += cost
      lines.push(
        plain
          ? `${r.name} | ${r.kind} | ${r.pm} | ${r.dev} | ${r.qa} | ${days} | ${r.price} | ¥${cost} | ${r.note}`
          : `| ${r.name} | ${r.kind} | ${r.pm} | ${r.dev} | ${r.qa} | ${days} | ${r.price} | ¥${cost.toLocaleString()} | ${r.note} |`
      )
    }
    const riskDays = Number(((sumDays * riskPct) / 100).toFixed(1))
    const totalDays = Number((sumDays + riskDays).toFixed(1))
    const totalCost = Math.round(sumCost * (1 + riskPct / 100))
    lines.push('')
    lines.push(
      `基础合计：${sumDays} 人日 / ¥${sumCost.toLocaleString()}；含 ${riskPct}% 风险预留总计：${totalDays} 人日 / ¥${totalCost.toLocaleString()}`
    )
    lines.push('')
  } else if (d.mode === 'table') {
    const cols = d.content.tableMeta?.cols || []
    const rows = (d.content.rows || []) as string[][]
    if (cols.length > 0) {
      lines.push(plain ? cols.join(' | ') : `| ${cols.join(' | ')} |\n| ${cols.map(() => '---').join(' | ')} |`)
    }
    for (const r of rows) {
      lines.push(plain ? r.join(' | ') : `| ${r.join(' | ')} |`)
    }
    lines.push('')
  } else if (d.mode === 'ppt') {
    ;(d.content.slides || []).forEach((s, idx) => {
      lines.push(`${plain ? '' : '## '}P${idx + 1} ${s.title}`)
      if (s.sub) lines.push(s.sub)
      for (const b of s.bullets || []) {
        lines.push(`${plain ? '* ' : '- '}${b}`)
      }
      if (s.note) lines.push(`演讲备注：${s.note}`)
      lines.push('')
    })
  } else {
    for (const s of d.content.sections || []) {
      lines.push(`${plain ? '' : '## '}${s.title}`)
      lines.push('')
      lines.push(s.body)
      lines.push('')
    }
  }

  if (opts.includeRefs !== false && d.citations.length > 0) {
    lines.push(`${plain ? '' : '## '}引用来源（不可变快照）`)
    for (const c of d.citations) {
      lines.push(`[${c.index}] [${c.tier}] ${c.title}（${c.origin} · ${c.version}）`)
    }
  }

  return lines.join('\n')
}

export async function buildDeliverableDocxBuffer(
  d: Deliverable,
  opts: { includeRefs?: boolean; includeMeta?: boolean } = {}
): Promise<Buffer> {
  const children: Array<Paragraph | Table> = [
    new Paragraph({
      text: d.title,
      heading: HeadingLevel.TITLE,
      spacing: { after: 180 }
    })
  ]

  if (opts.includeMeta !== false) {
    children.push(
      new Paragraph({
        children: [
          new TextRun({
            text: `版本：V${d.currentVersionNum}   |   状态：${d.status}   |   生成引擎：${d.modelUsed}`,
            color: '64748B',
            size: 20
          })
        ],
        spacing: { after: 240 }
      })
    )
  }

  if (d.mode === 'table' && d.content.tableMeta?.type === 'estimate') {
    const rows = (d.content.rows || []) as EstimateRow[]
    const headers = ['工作项/模块', '类型', '顾问', '研发', '测试', '小计人日', '单价', '估算费用', '假设说明']
    const tableRows: TableRow[] = [
      new TableRow({
        children: headers.map(
          (h) =>
            new TableCell({
              children: [new Paragraph({ children: [new TextRun({ text: h, bold: true, size: 20 })] })]
            })
        )
      })
    ]
    for (const r of rows) {
      const days = Number(r.pm || 0) + Number(r.dev || 0) + Number(r.qa || 0)
      const cost = days * Number(r.price || 0)
      const cells = [r.name, r.kind, String(r.pm), String(r.dev), String(r.qa), String(days), String(r.price), `¥${cost}`, r.note]
      tableRows.push(
        new TableRow({
          children: cells.map(
            (val) =>
              new TableCell({
                children: [new Paragraph({ children: [new TextRun({ text: val, size: 19 })] })]
              })
          )
        })
      )
    }
    children.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: tableRows }))
  } else if (d.mode === 'table') {
    const cols = d.content.tableMeta?.cols || []
    const rows = (d.content.rows || []) as string[][]
    const tableRows: TableRow[] = []
    if (cols.length > 0) {
      tableRows.push(
        new TableRow({
          children: cols.map(
            (c) =>
              new TableCell({
                children: [new Paragraph({ children: [new TextRun({ text: c, bold: true, size: 20 })] })]
              })
          )
        })
      )
    }
    for (const r of rows) {
      tableRows.push(
        new TableRow({
          children: r.map(
            (val) =>
              new TableCell({
                children: [new Paragraph({ children: [new TextRun({ text: val, size: 19 })] })]
              })
          )
        })
      )
    }
    if (tableRows.length > 0) {
      children.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: tableRows }))
    }
  } else if (d.mode === 'ppt') {
    ;(d.content.slides || []).forEach((s, idx) => {
      children.push(
        new Paragraph({
          text: `P${idx + 1} ${s.title}`,
          heading: HeadingLevel.HEADING_1,
          spacing: { before: 200, after: 100 }
        })
      )
      if (s.sub) children.push(new Paragraph({ text: s.sub, spacing: { after: 80 } }))
      for (const b of s.bullets || []) {
        children.push(new Paragraph({ text: `• ${b}`, spacing: { after: 60 } }))
      }
      if (s.note) {
        children.push(
          new Paragraph({
            children: [new TextRun({ text: `演讲备注：${s.note}`, italics: true, color: '475569' })],
            spacing: { after: 120 }
          })
        )
      }
    })
  } else {
    for (const s of d.content.sections || []) {
      children.push(
        new Paragraph({
          text: s.title,
          heading: HeadingLevel.HEADING_1,
          spacing: { before: 220, after: 100 }
        })
      )
      for (const para of s.body.split('\n')) {
        children.push(new Paragraph({ text: para, spacing: { after: 90 } }))
      }
    }
  }

  if (opts.includeRefs !== false && d.citations.length > 0) {
    children.push(
      new Paragraph({
        text: '引用来源（锁定快照）',
        heading: HeadingLevel.HEADING_1,
        spacing: { before: 260, after: 100 }
      })
    )
    for (const c of d.citations) {
      children.push(
        new Paragraph({
          alignment: AlignmentType.LEFT,
          children: [
            new TextRun({ text: `[${c.index}] `, bold: true, color: '4361EE' }),
            new TextRun({ text: `${c.title}（${c.origin} · ${c.version}）` })
          ],
          spacing: { after: 60 }
        })
      )
    }
  }

  const doc = new Document({
    styles: {
      default: {
        document: {
          run: { font: 'Microsoft YaHei', size: 21 }
        }
      }
    },
    sections: [{ children }]
  })

  return Buffer.from(await Packer.toBuffer(doc))
}

/**
 * Generates real .xlsx workbook via ExcelJS.
 * For workload estimates (tableMeta.type === 'estimate'), writes REAL Excel formulas
 * (=SUM(C2:E2), =F2*G2, =SUM(...), risk reserve formula) so modifying parameters in Excel/WPS recalculates live!
 */
export async function buildDeliverableXlsxBuffer(d: Deliverable): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  wb.creator = 'Zhixu Desktop'
  wb.created = new Date()

  const sheet = wb.addWorksheet(d.title.slice(0, 28) || 'Sheet1', {
    views: [{ state: 'frozen', ySplit: 1 }]
  })

  if (d.mode === 'table' && d.content.tableMeta?.type === 'estimate') {
    const rows = (d.content.rows || []) as EstimateRow[]
    const riskPct = Number(d.content.tableMeta.riskPct ?? 15)

    sheet.columns = [
      { header: '工作项/模块', key: 'name', width: 32 },
      { header: '类型', key: 'kind', width: 14 },
      { header: '顾问/产品(人日)', key: 'pm', width: 16 },
      { header: '研发(人日)', key: 'dev', width: 14 },
      { header: '测试(人日)', key: 'qa', width: 14 },
      { header: '小计人日', key: 'days', width: 14 },
      { header: '单价(元/人日)', key: 'price', width: 16 },
      { header: '估算费用(元)', key: 'cost', width: 18 },
      { header: '估算假设与风险', key: 'note', width: 38 }
    ]

    styleHeaderRow(sheet.getRow(1))

    let sumPm = 0
    let sumDev = 0
    let sumQa = 0
    let sumDays = 0
    let sumCost = 0

    rows.forEach((r, i) => {
      const rowNum = i + 2
      const pm = Number(r.pm || 0)
      const dev = Number(r.dev || 0)
      const qa = Number(r.qa || 0)
      const price = Number(r.price || 0)
      const days = pm + dev + qa
      const cost = days * price
      sumPm += pm
      sumDev += dev
      sumQa += qa
      sumDays += days
      sumCost += cost

      const excelRow = sheet.addRow({
        name: r.name,
        kind: r.kind,
        pm,
        dev,
        qa,
        days: { formula: `SUM(C${rowNum}:E${rowNum})`, result: days },
        price,
        cost: { formula: `F${rowNum}*G${rowNum}`, result: cost },
        note: r.note
      })
      excelRow.getCell('G').numFmt = '¥#,##0'
      excelRow.getCell('H').numFmt = '¥#,##0'
    })

    const lastDataRow = rows.length + 1
    const baseRowNum = lastDataRow + 1
    const baseRow = sheet.addRow({
      name: '基础人日合计',
      kind: '—',
      pm: { formula: `SUM(C2:C${lastDataRow})`, result: sumPm },
      dev: { formula: `SUM(D2:D${lastDataRow})`, result: sumDev },
      qa: { formula: `SUM(E2:E${lastDataRow})`, result: sumQa },
      days: { formula: `SUM(F2:F${lastDataRow})`, result: sumDays },
      price: '—',
      cost: { formula: `SUM(H2:H${lastDataRow})`, result: sumCost },
      note: '不含风险预留'
    })
    styleSummaryRow(baseRow)
    baseRow.getCell('H').numFmt = '¥#,##0'

    const riskRate = riskPct / 100
    const riskDays = Number((sumDays * riskRate).toFixed(1))
    const totalDays = Number((sumDays + riskDays).toFixed(1))
    const totalCost = Math.round(sumCost * (1 + riskRate))
    const totalRow = sheet.addRow({
      name: `含 ${riskPct}% 风险预留总计`,
      kind: `${riskPct}%`,
      pm: '',
      dev: '',
      qa: '',
      days: { formula: `ROUND(F${baseRowNum}*(1+${riskRate}),1)`, result: totalDays },
      price: '—',
      cost: { formula: `ROUND(H${baseRowNum}*(1+${riskRate}),0)`, result: totalCost },
      note: '对外报价须人工最终核定'
    })
    styleSummaryRow(totalRow)
    totalRow.getCell('H').numFmt = '¥#,##0'

    sheet.autoFilter = { from: 'A1', to: `I${lastDataRow}` }
  } else if (d.mode === 'table') {
    const cols = d.content.tableMeta?.cols || ['列1', '列2', '列3']
    const rows = (d.content.rows || []) as string[][]
    sheet.columns = cols.map((c, idx) => ({
      header: c,
      key: `c${idx}`,
      width: Math.max(16, Math.min(42, c.length * 2.5 + 8))
    }))
    styleHeaderRow(sheet.getRow(1))
    for (const r of rows) {
      sheet.addRow(r)
    }
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: rows.length + 1, column: cols.length } }
  } else {
    sheet.columns = [
      { header: '章节/页码', key: 'title', width: 32 },
      { header: '正文内容', key: 'body', width: 72 }
    ]
    styleHeaderRow(sheet.getRow(1))
    if (d.mode === 'ppt') {
      ;(d.content.slides || []).forEach((s, i) => {
        sheet.addRow({ title: `P${i + 1} ${s.title}`, body: [...(s.bullets || []), s.note].join('\n') })
      })
    } else {
      for (const s of d.content.sections || []) {
        sheet.addRow({ title: s.title, body: s.body })
      }
    }
  }

  return Buffer.from(await wb.xlsx.writeBuffer())
}

export function buildPdfPrintHtml(
  title: string,
  markdownOrHtmlBody: string,
  opts: { watermark?: string; landscape?: boolean; isPreformatted?: boolean; pdfFont?: string } = {}
): string {
  const font = opts.pdfFont || '"PingFang SC", "Microsoft YaHei", sans-serif'
  const bodyHtml = opts.isPreformatted
    ? `<pre style="white-space:pre-wrap;font-family:inherit;line-height:1.75">${escHtml(markdownOrHtmlBody)}</pre>`
    : markdownOrHtmlBody
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>${escHtml(title)}</title>
<style>
  @page { size: A4 ${opts.landscape ? 'landscape' : 'portrait'}; margin: 16mm 14mm; }
  body { font-family: ${font}; color: #172033; font-size: 12.5px; line-height: 1.7; position: relative; }
  h1 { font-size: 20px; color: #1e3a8a; border-bottom: 2px solid #4361ee; padding-bottom: 8px; }
  h2 { font-size: 15px; color: #172033; margin-top: 18px; break-after: avoid; }
  table { width: 100%; border-collapse: collapse; margin: 12px 0; font-size: 11.5px; }
  th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; }
  th { background: #eef2ff; color: #1e293b; }
  .section { break-inside: avoid; margin-bottom: 14px; }
  .watermark { position: fixed; top: 45%; left: 22%; font-size: 46px; color: rgba(67,97,238,0.08); transform: rotate(-28deg); pointer-events: none; z-index: 0; }
</style></head><body>
${opts.watermark ? `<div class="watermark">${escHtml(opts.watermark)}</div>` : ''}
<h1>${escHtml(title)}</h1>
${bodyHtml}
</body></html>`
}

export async function exportDeliverableToFile(
  d: Deliverable,
  format: ExportFormat,
  targetDir: string,
  opts: {
    includeRefs?: boolean
    includeMeta?: boolean
    slideIdx?: number
    pdfFont?: string
    watermark?: string
    landscape?: boolean
  } = {}
): Promise<ExportResult> {
  fs.mkdirSync(targetDir, { recursive: true })
  const baseName = `${sanitizeFileName(d.title)}_V${d.currentVersionNum}`

  if (format === 'md' || format === 'txt') {
    const ext = format === 'md' ? '.md' : '.txt'
    const filePath = path.join(targetDir, baseName + ext)
    fs.writeFileSync(
      filePath,
      buildDeliverableMarkdown(d, {
        includeRefs: opts.includeRefs,
        includeMeta: opts.includeMeta,
        plain: format === 'txt'
      }),
      'utf8'
    )
    return { filePath, format, suggestedFileName: baseName + ext }
  }

  if (format === 'docx') {
    const filePath = path.join(targetDir, `${baseName}.docx`)
    const buf = await buildDeliverableDocxBuffer(d, opts)
    fs.writeFileSync(filePath, buf)
    return { filePath, format, suggestedFileName: `${baseName}.docx` }
  }

  if (format === 'xlsx') {
    const filePath = path.join(targetDir, `${baseName}.xlsx`)
    const buf = await buildDeliverableXlsxBuffer(d)
    fs.writeFileSync(filePath, buf)
    return { filePath, format, suggestedFileName: `${baseName}.xlsx` }
  }

  if (format === 'pptx') {
    const filePath = path.join(targetDir, `${baseName}.pptx`)
    const slides = d.content.slides || [
      {
        title: d.title,
        layout: 'cover' as const,
        sub: `版本 V${d.currentVersionNum}`,
        bullets: (d.content.sections || []).slice(0, 4).map((s) => s.title),
        note: ''
      }
    ]
    const buf = await compileSlidesToPptxBuffer({
      title: d.title,
      slides,
      theme: d.content.pptTheme || 'navy',
      includeNotes: opts.includeMeta !== false
    })
    fs.writeFileSync(filePath, buf)
    return { filePath, format, suggestedFileName: `${baseName}.pptx` }
  }

  if (format === 'svg') {
    const slides = d.content.slides || []
    const idx = Math.max(0, Math.min(opts.slideIdx ?? 0, slides.length - 1))
    const sl = slides[idx]
    const svg = sl ? renderSlideSvg(sl, idx, slides.length, d.content.pptTheme || 'navy') : '<svg/>'
    const filePath = path.join(targetDir, `${baseName}_P${idx + 1}.svg`)
    fs.writeFileSync(filePath, svg, 'utf8')
    return { filePath, format, suggestedFileName: `${baseName}_P${idx + 1}.svg` }
  }

  if (format === 'html') {
    const filePath = path.join(targetDir, `${baseName}_原型.html`)
    const html =
      d.content.protoHtml ||
      buildPdfPrintHtml(d.title, buildDeliverableMarkdown(d, opts), { isPreformatted: true })
    fs.writeFileSync(filePath, html, 'utf8')
    return { filePath, format, suggestedFileName: `${baseName}_原型.html` }
  }

  // PDF: return HTML payload for Electron Main process hidden BrowserWindow.printToPDF()
  const pdfHtml = buildPdfPrintHtml(d.title, buildDeliverableMarkdown(d, opts), {
    isPreformatted: true,
    watermark: opts.watermark,
    landscape: opts.landscape ?? d.mode !== 'doc',
    pdfFont: opts.pdfFont
  })
  return {
    format: 'pdf',
    pdfHtml,
    suggestedFileName: `${baseName}.pdf`
  }
}

export async function exportPlanTasksToFile(
  tasks: PlanTask[],
  projects: Project[],
  format: ExportFormat,
  targetDir: string,
  pdfFont?: string
): Promise<ExportResult> {
  fs.mkdirSync(targetDir, { recursive: true })
  const projName = (id: string) => projects.find((p) => p.id === id)?.name || '未归属'
  const dateTag = new Date().toISOString().slice(0, 10).replace(/-/g, '')
  const baseName = `项目计划排期_${dateTag}`

  const mdLines = [
    `# 项目计划排期导出（${dateTag}）`,
    '',
    '| 归属项目 | 任务名称 | 优先级 | 状态 | 负责人 | 起止日期 | 进度 | 里程碑 | 备注 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...tasks.map(
      (t) =>
        `| ${projName(t.projectId)} | ${t.name} | ${t.priority} | ${t.status} | ${t.role} | ${t.startDate}~${t.endDate} | ${t.pct}% | ${t.isMilestone ? '是' : '否'} | ${t.note} |`
    )
  ]
  const md = mdLines.join('\n')

  if (format === 'xlsx') {
    const wb = new ExcelJS.Workbook()
    const sheet = wb.addWorksheet('项目计划', { views: [{ state: 'frozen', ySplit: 1 }] })
    sheet.columns = [
      { header: '归属项目', key: 'proj', width: 24 },
      { header: '任务/里程碑', key: 'name', width: 30 },
      { header: '优先级', key: 'pri', width: 12 },
      { header: '状态', key: 'status', width: 12 },
      { header: '负责人', key: 'role', width: 14 },
      { header: '开始日期', key: 'start', width: 14 },
      { header: '结束日期', key: 'end', width: 14 },
      { header: '进度(%)', key: 'pct', width: 11 },
      { header: '里程碑', key: 'ms', width: 10 },
      { header: '备注', key: 'note', width: 34 }
    ]
    styleHeaderRow(sheet.getRow(1))
    for (const t of tasks) {
      sheet.addRow({
        proj: projName(t.projectId),
        name: t.name,
        pri: t.priority,
        status: t.status,
        role: t.role,
        start: t.startDate,
        end: t.endDate,
        pct: t.pct,
        ms: t.isMilestone ? '是' : '否',
        note: t.note
      })
    }
    sheet.autoFilter = { from: 'A1', to: `J${tasks.length + 1}` }
    const filePath = path.join(targetDir, `${baseName}.xlsx`)
    fs.writeFileSync(filePath, Buffer.from(await wb.xlsx.writeBuffer()))
    return { filePath, format, suggestedFileName: `${baseName}.xlsx` }
  }

  if (format === 'md' || format === 'txt') {
    const ext = format === 'md' ? '.md' : '.txt'
    const filePath = path.join(targetDir, baseName + ext)
    fs.writeFileSync(filePath, md, 'utf8')
    return { filePath, format, suggestedFileName: baseName + ext }
  }

  if (format === 'docx') {
    const rows = [
      new TableRow({
        children: ['归属项目', '任务名称', '优先级', '状态', '负责人', '起止日期', '进度'].map(
          (h) =>
            new TableCell({
              children: [new Paragraph({ children: [new TextRun({ text: h, bold: true, size: 19 })] })]
            })
        )
      }),
      ...tasks.map(
        (t) =>
          new TableRow({
            children: [
              projName(t.projectId),
              t.name,
              t.priority,
              t.status,
              t.role,
              `${t.startDate}~${t.endDate}`,
              `${t.pct}%`
            ].map(
              (v) =>
                new TableCell({
                  children: [new Paragraph({ children: [new TextRun({ text: v, size: 18 })] })]
                })
            )
          })
      )
    ]
    const doc = new Document({
      sections: [
        {
          children: [
            new Paragraph({ text: `项目计划排期（${dateTag}）`, heading: HeadingLevel.TITLE }),
            new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows })
          ]
        }
      ]
    })
    const filePath = path.join(targetDir, `${baseName}.docx`)
    fs.writeFileSync(filePath, Buffer.from(await Packer.toBuffer(doc)))
    return { filePath, format, suggestedFileName: `${baseName}.docx` }
  }

  return {
    format: 'pdf',
    pdfHtml: buildPdfPrintHtml(`项目计划排期（${dateTag}）`, md, {
      isPreformatted: true,
      landscape: true,
      pdfFont
    }),
    suggestedFileName: `${baseName}.pdf`
  }
}

export async function createWorkspaceBackupZip(dataDir: string, targetFilePath: string): Promise<string> {
  const zip = new JSZip()
  const dbFile = path.join(dataDir, 'zhixu.db')
  if (fs.existsSync(dbFile)) {
    zip.file('zhixu.db', fs.readFileSync(dbFile))
  }
  for (const sub of ['templates', 'snapshots']) {
    const dir = path.join(dataDir, sub)
    if (!fs.existsSync(dir)) continue
    const folder = zip.folder(sub)
    for (const f of fs.readdirSync(dir)) {
      const full = path.join(dir, f)
      if (fs.statSync(full).isFile()) {
        folder?.file(f, fs.readFileSync(full))
      }
    }
  }
  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
  fs.mkdirSync(path.dirname(targetFilePath), { recursive: true })
  fs.writeFileSync(targetFilePath, buf)
  return targetFilePath
}

function styleHeaderRow(row: ExcelJS.Row): void {
  row.font = { name: 'Microsoft YaHei', bold: true, size: 11, color: { argb: 'FF1E293B' } }
  row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEEF2FF' } }
  row.alignment = { vertical: 'middle' }
  row.height = 24
}

function styleSummaryRow(row: ExcelJS.Row): void {
  row.font = { name: 'Microsoft YaHei', bold: true, size: 11, color: { argb: 'FF1E3A8A' } }
  row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3F6FF' } }
  row.height = 22
}
