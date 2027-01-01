import React, { useEffect, useMemo, useRef, useState } from 'react'
import { renderAsync } from 'docx-preview'
import * as pdfjsLib from 'pdfjs-dist'
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  ChevronLeft,
  ChevronRight,
  Code2,
  Eye,
  FileImage,
  FileSpreadsheet,
  FileText,
  Loader2,
  Presentation,
  Search,
  ZoomIn,
  ZoomOut
} from 'lucide-react'
import type {
  DocumentRichPreview,
  PreviewSheetData,
  PreviewSlideData
} from '@shared/types/domain'
import { resolveMarkdownAssetUrl } from '@shared/docasset-url'
import { renderPptxRich, type PptxRichViewer } from './pptx/pptxPreviewAdapter'

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = window.atob(base64)
  const len = binary.length
  const bytes = new Uint8Array(len)
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

function colIndexToLetters(idx: number): string {
  let n = idx + 1
  let s = ''
  while (n > 0) {
    const rem = (n - 1) % 26
    s = String.fromCharCode(65 + rem) + s
    n = Math.floor((n - 1) / 26)
  }
  return s
}

/* ==================== 1. Word (.docx) Viewer via docx-preview ==================== */
const DocxRenderer: React.FC<{ binaryBase64: string; fallbackHtml?: string }> = ({
  binaryBase64,
  fallbackHtml
}) => {
  const containerRef = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState(100)
  const [rendering, setRendering] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const host = containerRef.current
    if (!host) return

    setRendering(true)
    setError(null)
    host.innerHTML = ''

    const bytes = base64ToUint8Array(binaryBase64)
    renderAsync(bytes.buffer, host, undefined, {
      className: 'zhixu-docx',
      inWrapper: true,
      ignoreWidth: false,
      ignoreHeight: false,
      ignoreFonts: false,
      breakPages: true,
      ignoreLastRenderedPageBreak: true,
      experimental: true,
      useBase64URL: true
    })
      .then(() => {
        if (!cancelled) setRendering(false)
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err))
          setRendering(false)
        }
      })

    return () => {
      cancelled = true
    }
  }, [binaryBase64])

  return (
    <div className="doc-viewer-wrap">
      <div className="doc-toolbar">
        <div className="row gap6">
          <FileText size={14} style={{ color: 'var(--brand-text)' }} />
          <span className="pill blue">docx-preview 原生 Word 排版</span>
          {rendering && (
            <span className="row gap4 subtle">
              <Loader2 size={12} className="spin" /> 正在渲染页面…
            </span>
          )}
        </div>
        <div className="row gap6">
          <button
            type="button"
            className="btn ghost xs"
            onClick={() => setZoom((z) => Math.max(60, z - 10))}
            title="缩小"
          >
            <ZoomOut size={13} />
          </button>
          <span className="mono" style={{ minWidth: 42, textAlign: 'center', fontSize: 11.5 }}>
            {zoom}%
          </span>
          <button
            type="button"
            className="btn ghost xs"
            onClick={() => setZoom((z) => Math.min(160, z + 10))}
            title="放大"
          >
            <ZoomIn size={13} />
          </button>
          <button type="button" className="btn ghost xs" onClick={() => setZoom(100)}>
            重置
          </button>
        </div>
      </div>

      <div className="doc-paper-stage">
        {error ? (
          fallbackHtml ? (
            <div className="doc-fallback-paper" dangerouslySetInnerHTML={{ __html: fallbackHtml }} />
          ) : (
            <div className="notice amber">docx-preview 渲染失败：{error}</div>
          )
        ) : (
          <div
            className="doc-docx-zoom-host"
            style={{
              transform: `scale(${zoom / 100})`,
              transformOrigin: 'top center'
            }}
          >
            <div ref={containerRef} />
          </div>
        )}
      </div>
    </div>
  )
}

/* ==================== 2. PDF (.pdf) Viewer via pdfjs-dist ==================== */
const PdfPageCanvas: React.FC<{
  pdf: pdfjsLib.PDFDocumentProxy
  pageNum: number
  scale: number
}> = ({ pdf, pageNum, scale }) => {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [visible, setVisible] = useState(pageNum <= 3)
  const [rendered, setRendered] = useState(false)

  useEffect(() => {
    const el = wrapRef.current
    if (!el || visible) return
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true)
          obs.disconnect()
        }
      },
      { rootMargin: '400px 0px' }
    )
    obs.observe(el)
    return () => obs.disconnect()
  }, [visible])

  useEffect(() => {
    if (!visible) return
    let cancelled = false
    let renderTask: pdfjsLib.RenderTask | null = null

    pdf.getPage(pageNum).then((page) => {
      if (cancelled || !canvasRef.current) return
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const viewport = page.getViewport({ scale })
      const canvas = canvasRef.current
      const ctx = canvas.getContext('2d')
      if (!ctx) return

      canvas.width = Math.floor(viewport.width * dpr)
      canvas.height = Math.floor(viewport.height * dpr)
      canvas.style.width = `${Math.floor(viewport.width)}px`
      canvas.style.height = `${Math.floor(viewport.height)}px`

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      renderTask = page.render({ canvasContext: ctx, viewport })
      renderTask.promise
        .then(() => {
          if (!cancelled) setRendered(true)
        })
        .catch(() => {
          // cancelled on scale change
        })
    })

    return () => {
      cancelled = true
      if (renderTask) {
        try {
          renderTask.cancel()
        } catch {
          // ignore
        }
      }
    }
  }, [pdf, pageNum, scale, visible])

  return (
    <div ref={wrapRef} className="doc-pdf-page" data-page={pageNum}>
      <canvas ref={canvasRef} style={{ display: 'block', background: '#fff' }} />
      {!rendered && <div className="doc-pdf-placeholder">正在渲染第 {pageNum} 页…</div>}
      <div className="doc-pdf-page-num">第 {pageNum} 页</div>
    </div>
  )
}

const PdfRenderer: React.FC<{ binaryBase64: string }> = ({ binaryBase64 }) => {
  const stageRef = useRef<HTMLDivElement>(null)
  const [pdf, setPdf] = useState<pdfjsLib.PDFDocumentProxy | null>(null)
  const [numPages, setNumPages] = useState(0)
  const [curPage, setCurPage] = useState(1)
  const [scale, setScale] = useState(1.2)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    let loadedDoc: pdfjsLib.PDFDocumentProxy | null = null
    setLoading(true)
    setError(null)
    setPdf(null)

    const bytes = base64ToUint8Array(binaryBase64)
    const task = pdfjsLib.getDocument({ data: bytes })
    task.promise
      .then((doc) => {
        if (cancelled) {
          doc.destroy()
          return
        }
        loadedDoc = doc
        setPdf(doc)
        setNumPages(doc.numPages)
        setCurPage(1)
        setLoading(false)
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err))
          setLoading(false)
        }
      })

    return () => {
      cancelled = true
      if (loadedDoc) loadedDoc.destroy()
    }
  }, [binaryBase64])

  const jumpToPage = (target: number) => {
    const p = Math.max(1, Math.min(numPages, target))
    setCurPage(p)
    const el = stageRef.current?.querySelector(`[data-page="${p}"]`)
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <div className="doc-viewer-wrap">
      <div className="doc-toolbar">
        <div className="row gap6">
          <FileText size={14} style={{ color: 'var(--red-text)' }} />
          <span className="pill red">PDF.js 矢量渲染引擎</span>
          {numPages > 0 && (
            <div className="row gap4">
              <button
                type="button"
                className="btn ghost xs"
                disabled={curPage <= 1}
                onClick={() => jumpToPage(curPage - 1)}
              >
                <ChevronLeft size={13} />
              </button>
              <span className="mono" style={{ fontSize: 11.5 }}>
                {curPage} / {numPages} 页
              </span>
              <button
                type="button"
                className="btn ghost xs"
                disabled={curPage >= numPages}
                onClick={() => jumpToPage(curPage + 1)}
              >
                <ChevronRight size={13} />
              </button>
            </div>
          )}
        </div>
        <div className="row gap6">
          <button
            type="button"
            className="btn ghost xs"
            onClick={() => setScale((s) => Math.max(0.7, Number((s - 0.15).toFixed(2))))}
          >
            <ZoomOut size={13} />
          </button>
          <span className="mono" style={{ minWidth: 42, textAlign: 'center', fontSize: 11.5 }}>
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            className="btn ghost xs"
            onClick={() => setScale((s) => Math.min(2.2, Number((s + 0.15).toFixed(2))))}
          >
            <ZoomIn size={13} />
          </button>
        </div>
      </div>

      <div className="doc-paper-stage" ref={stageRef}>
        {loading && (
          <div className="row gap6 subtle" style={{ padding: 24, justifyContent: 'center' }}>
            <Loader2 size={15} className="spin" /> 正在解析 PDF 页面…
          </div>
        )}
        {error && <div className="notice red">PDF 渲染失败：{error}</div>}
        {pdf &&
          Array.from({ length: numPages }, (_, i) => i + 1).map((pageNum) => (
            <PdfPageCanvas key={pageNum} pdf={pdf} pageNum={pageNum} scale={scale} />
          ))}
      </div>
    </div>
  )
}

/* ==================== 3. Spreadsheet (.xlsx / .csv) Viewer ==================== */
const SpreadsheetRenderer: React.FC<{ sheets: PreviewSheetData[] }> = ({ sheets }) => {
  const [activeIdx, setActiveIdx] = useState(0)
  const [query, setQuery] = useState('')
  const sheet = sheets[activeIdx] || sheets[0]

  const { mergeOriginMap, coveredCells } = useMemo(() => {
    const origins = new Map<string, { rowSpan: number; colSpan: number }>()
    const covered = new Set<string>()
    if (!sheet) return { mergeOriginMap: origins, coveredCells: covered }

    for (const m of sheet.merges || []) {
      const rowSpan = m.bottom - m.top + 1
      const colSpan = m.right - m.left + 1
      if (rowSpan <= 1 && colSpan <= 1) continue
      origins.set(`${m.top}:${m.left}`, { rowSpan, colSpan })
      for (let r = m.top; r <= m.bottom; r++) {
        for (let c = m.left; c <= m.right; c++) {
          if (r === m.top && c === m.left) continue
          covered.add(`${r}:${c}`)
        }
      }
    }
    return { mergeOriginMap: origins, coveredCells: covered }
  }, [sheet])

  const q = query.trim().toLowerCase()
  const matchCount = useMemo(() => {
    if (!q || !sheet) return 0
    let count = 0
    for (const row of sheet.rows) {
      for (const cell of row) {
        if (cell.toLowerCase().includes(q)) count++
      }
    }
    return count
  }, [sheet, q])

  if (!sheet) return <div className="notice">工作簿为空。</div>

  return (
    <div className="doc-viewer-wrap">
      <div className="doc-toolbar">
        <div className="row wrap gap6">
          <FileSpreadsheet size={14} style={{ color: 'var(--green-text)' }} />
          <span className="pill green">ExcelJS 工作簿表格视图</span>
          <span className="subtle mono">
            {sheet.rows.length}
            {sheet.truncatedRows ? ` / ${sheet.totalRows}` : ''} 行 × {sheet.totalCols} 列
          </span>
          {sheet.truncatedRows && (
            <span className="pill amber">仅预览前 500 行 · 完整数据请打开原文件</span>
          )}
        </div>
        <div className="row gap6">
          <div className="row gap4" style={{ position: 'relative' }}>
            <Search size={12} className="subtle" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="表内单元格高亮检索…"
              style={{ width: 170, height: 26, padding: '0 8px', fontSize: 11.5 }}
            />
          </div>
          {q && <span className="pill blue">命中 {matchCount} 格</span>}
        </div>
      </div>

      <div className="doc-sheet-scroll">
        <table className="doc-sheet-table">
          <thead>
            <tr>
              <th className="doc-sheet-corner">#</th>
              {Array.from({ length: sheet.totalCols }, (_, c) => (
                <th key={c} className="doc-sheet-colhd">
                  {colIndexToLetters(c)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sheet.rows.map((row, rIdx) => (
              <tr key={rIdx} className={rIdx === 0 ? 'doc-sheet-first-row' : undefined}>
                <td className="doc-sheet-rownum">{rIdx + 1}</td>
                {row.map((val, cIdx) => {
                  const key = `${rIdx}:${cIdx}`
                  if (coveredCells.has(key)) return null
                  const span = mergeOriginMap.get(key)
                  const hit = q.length > 0 && val.toLowerCase().includes(q)
                  return (
                    <td
                      key={cIdx}
                      rowSpan={span?.rowSpan}
                      colSpan={span?.colSpan}
                      className={hit ? 'doc-sheet-cell-hit' : undefined}
                      title={val}
                    >
                      {val}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {sheets.length > 1 && (
        <div className="doc-sheet-tabs">
          {sheets.map((sh, i) => (
            <button
              key={`${sh.name}_${i}`}
              type="button"
              className={`doc-sheet-tab ${i === activeIdx ? 'active' : ''}`}
              onClick={() => setActiveIdx(i)}
            >
              {sh.name} ({sh.totalRows})
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/* ==================== 4. Markdown (.md) Viewer via react-markdown + remark-gfm ==================== */
const SafeImg: React.FC<React.ImgHTMLAttributes<HTMLImageElement>> = ({ alt, src, ...rest }) => {
  const [failed, setFailed] = useState(false)
  const url = typeof src === 'string' ? src : ''
  if (!url) return null
  if (failed) {
    let name = url
    try {
      name = decodeURIComponent(url.replace(/^docasset:\/\/asset\//, '').split('/').pop() || url)
    } catch {
      // keep encoded form
    }
    return (
      <span className="doc-md-img-missing">
        <FileImage size={13} />
        <span>{name} · 图片缺失或不在已挂载目录内</span>
      </span>
    )
  }
  return (
    <img
      {...rest}
      src={url}
      alt={alt || ''}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  )
}

const MarkdownRenderer: React.FC<{ text: string; basePath?: string }> = ({ text, basePath }) => {
  const [showRaw, setShowRaw] = useState(false)
  return (
    <div className="doc-viewer-wrap">
      <div className="doc-toolbar">
        <div className="row gap6">
          <FileText size={14} style={{ color: 'var(--brand-text)' }} />
          <span className="pill blue">react-markdown · GFM 排版</span>
        </div>
        <button type="button" className="btn ghost xs" onClick={() => setShowRaw((v) => !v)}>
          {showRaw ? (
            <>
              <Eye size={12} /> 渲染预览
            </>
          ) : (
            <>
              <Code2 size={12} /> 查看源码
            </>
          )}
        </button>
      </div>
      <div className="doc-md-scroll">
        {showRaw ? (
          <pre className="doc-code-pre">{text}</pre>
        ) : (
          <article className="doc-md-prose">
            <ReactMarkdown
              remarkPlugins={[remarkGfm]}
              urlTransform={(url) => resolveMarkdownAssetUrl(url, basePath)}
              components={{ img: SafeImg }}
            >
              {text}
            </ReactMarkdown>
          </article>
        )}
      </div>
    </div>
  )
}

/* ==================== 5. PowerPoint (.pptx) Slide Deck Viewer ==================== */
// pptx-preview 把压缩包内媒体统一转成 data URL 注入；EMF/WMF 等位图 Chromium
// 无法解码，渲染失败的 <img> 统一替换为占位提示，避免整页裂图。
const markBrokenPptxImg = (img: HTMLImageElement) => {
  const mime = /^data:image\/([^;,]+)/.exec(img.src)?.[1] ?? ''
  const hint =
    mime === 'x-emf' || mime === 'x-wmf'
      ? 'EMF/WMF 图片暂不支持版式预览'
      : '图片无法加载'
  const ph = document.createElement('span')
  ph.className = 'doc-pptx-img-missing'
  ph.setAttribute('style', img.getAttribute('style') || '')
  ph.title = hint
  ph.textContent = hint
  img.replaceWith(ph)
}

const PptxRenderer: React.FC<{ slides: PreviewSlideData[]; page: number; basePath?: string }> = ({
  slides,
  page,
  basePath
}) => {
  const [idx, setIdx] = useState(() => Math.max(0, slides.findIndex(s => s.index === page)))
  const slide = slides[idx] || slides[0]
  // True layout rendering via pptx-preview requires the file bytes through the
  // docasset:// protocol; legacy .ppt and missing paths keep the text view.
  const isPptx = Boolean(basePath && basePath.toLowerCase().endsWith('.pptx'))
  const [viewMode, setViewMode] = useState<'rich' | 'text'>(isPptx ? 'rich' : 'text')
  const [richLoading, setRichLoading] = useState(false)
  const [richError, setRichError] = useState<string | null>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const viewerRef = useRef<PptxRichViewer | null>(null)

  useEffect(() => {
    if (viewMode !== 'rich') return
    const stage = stageRef.current
    if (!stage || !basePath) return
    let cancelled = false
    const ctrl = new AbortController()
    const host = document.createElement('div')
    // Capture-phase listener swaps <img> elements that fail to decode for placeholders.
    host.addEventListener(
      'error',
      (e) => {
        if (e.target instanceof HTMLImageElement) markBrokenPptxImg(e.target)
      },
      true
    )
    stage.appendChild(host)
    setRichLoading(true)
    setRichError(null)

    fetch(`docasset://asset/${encodeURIComponent(basePath)}`, { signal: ctrl.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`读取演示文稿失败 (${res.status})`)
        return res.arrayBuffer()
      })
      .then((buf) => {
        if (cancelled) return null
        return renderPptxRich(host, buf).then((viewer) => {
          viewerRef.current = viewer
          // Images already broken before the error listener saw them (data URLs
          // fail synchronously) are swept once after the layout render settles.
          host.querySelectorAll('img').forEach((el) => {
            if (el instanceof HTMLImageElement && el.complete && el.naturalWidth === 0) {
              markBrokenPptxImg(el)
            }
          })
        })
      })
      .catch((err) => {
        if (cancelled) return
        setRichError(err instanceof Error ? err.message : String(err))
        setViewMode('text')
      })
      .finally(() => {
        if (!cancelled) setRichLoading(false)
      })

    return () => {
      cancelled = true
      ctrl.abort()
      try {
        viewerRef.current?.destroy()
      } catch {
        // ignore double-destroy
      }
      viewerRef.current = null
      host.remove()
    }
  }, [viewMode, basePath])

  if (!slide && viewMode === 'text') return <div className="notice">未检测到幻灯片页面。</div>

  return (
    <div className="doc-viewer-wrap">
      <div className="doc-toolbar">
        <div className="row gap6">
          <Presentation size={14} style={{ color: 'var(--amber-text)' }} />
          {isPptx ? (
            <div className="row gap4 doc-view-toggle">
              <button
                type="button"
                className={viewMode === 'rich' ? 'active' : ''}
                onClick={() => setViewMode('rich')}
              >
                版式渲染
              </button>
              <button
                type="button"
                className={viewMode === 'text' ? 'active' : ''}
                onClick={() => setViewMode('text')}
              >
                文本视图
              </button>
            </div>
          ) : (
            <span className="pill amber">PPTX 演示文稿视图</span>
          )}
          {viewMode === 'text' && slides.length > 0 && (
            <span className="mono subtle">
              第 {idx + 1} / {slides.length} 页
            </span>
          )}
        </div>
        {viewMode === 'text' && (
          <div className="row gap6">
            <button
              type="button"
              className="btn ghost xs"
              disabled={idx <= 0}
              onClick={() => setIdx((i) => Math.max(0, i - 1))}
            >
              <ChevronLeft size={13} /> 上一页
            </button>
            <button
              type="button"
              className="btn ghost xs"
              disabled={idx >= slides.length - 1}
              onClick={() => setIdx((i) => Math.min(slides.length - 1, i + 1))}
            >
              下一页 <ChevronRight size={13} />
            </button>
          </div>
        )}
      </div>

      {viewMode === 'rich' ? (
        <div className="doc-pptx-rich-stage">
          <div className="doc-pptx-rich-host" ref={stageRef} />
          {richLoading && (
            <div className="row gap6 subtle" style={{ padding: 24, justifyContent: 'center' }}>
              <Loader2 size={15} className="spin" /> 正在渲染幻灯片版式…
            </div>
          )}
          {richError && (
            <div className="notice red" style={{ marginTop: 12 }}>
              版式渲染失败，已切换文本视图：{richError}
            </div>
          )}
        </div>
      ) : (
        <div className="doc-pptx-layout">
          <div className="doc-pptx-rail">
            {slides.map((s, i) => (
              <button
                key={s.index}
                type="button"
                className={`doc-pptx-thumb ${i === idx ? 'active' : ''}`}
                onClick={() => setIdx(i)}
              >
                <span className="mono subtle">#{s.index}</span>
                <span className="ellipsis">{s.title}</span>
              </button>
            ))}
          </div>

          <div className="doc-pptx-stage">
            {!slide ? (
              <div className="notice">未检测到幻灯片页面。</div>
            ) : (
              <>
                <div className="doc-pptx-canvas">
                  <h3>{slide.hidden && <span className="pill amber">隐藏页 · 仅预览</span>} {slide.title}</h3>
                  {slide.charts?.map((chart, i) => <p key={i}>图表 · {chart}</p>)}
                  {slide.ocr?.map((text, i) => <p key={i}>图片识别 · {text}</p>)}
                  {slide.paragraphs.length > 0 && (
                    <ul>
                      {slide.paragraphs.map((p, pi) => (
                        <li key={pi}>{p}</li>
                      ))}
                    </ul>
                  )}
                  {slide.tables.map((tbl, ti) => (
                    <table key={ti} className="doc-pptx-table">
                      <tbody>
                        {tbl.map((r, ri) => (
                          <tr key={ri}>
                            {r.map((c, ci) =>
                              ri === 0 ? <th key={ci}>{c}</th> : <td key={ci}>{c}</td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ))}
                </div>
                {slide.notes && (
                  <div className="doc-pptx-notes">
                    <strong>演讲者备注：</strong>
                    <span>{slide.notes}</span>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

/* ==================== 6. HTML & Code / Plain Text Viewers ==================== */
const HtmlRenderer: React.FC<{ html: string }> = ({ html }) => {
  const [showRaw, setShowRaw] = useState(false)
  return (
    <div className="doc-viewer-wrap">
      <div className="doc-toolbar">
        <div className="row gap6">
          <Eye size={14} style={{ color: 'var(--brand-text)' }} />
          <span className="pill blue">HTML 沙箱安全预览</span>
        </div>
        <button type="button" className="btn ghost xs" onClick={() => setShowRaw((v) => !v)}>
          {showRaw ? '页面预览' : '查看 HTML 源码'}
        </button>
      </div>
      {showRaw ? (
        <div className="doc-md-scroll">
          <pre className="doc-code-pre">{html}</pre>
        </div>
      ) : (
        <iframe
          title="HTML 文档安全预览"
          sandbox=""
          srcDoc={html}
          style={{ width: '100%', flex: 1, minHeight: 420, border: 'none', background: '#fff' }}
        />
      )}
    </div>
  )
}

const CodeTextRenderer: React.FC<{ text: string; language: string }> = ({ text, language }) => {
  const [wrap, setWrap] = useState(true)
  const lines = useMemo(() => text.split(/\r?\n/), [text])
  return (
    <div className="doc-viewer-wrap">
      <div className="doc-toolbar">
        <div className="row gap6">
          <Code2 size={14} style={{ color: 'var(--brand-text)' }} />
          <span className="pill">{language.toUpperCase()}</span>
          <span className="mono subtle">共 {lines.length} 行</span>
        </div>
        <button type="button" className="btn ghost xs" onClick={() => setWrap((w) => !w)}>
          {wrap ? '取消自动换行' : '开启自动换行'}
        </button>
      </div>
      <div className="doc-code-scroll">
        <table className="doc-code-table">
          <tbody>
            {lines.slice(0, 3000).map((line, i) => (
              <tr key={i}>
                <td className="doc-code-ln">{i + 1}</td>
                <td className={`doc-code-line ${wrap ? 'wrap' : ''}`}>{line || ' '}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/* ==================== Unified Open-Source Rich Document Viewer ==================== */
export const DocumentViewer: React.FC<{
  preview: DocumentRichPreview
  page?: number
  basePath?: string
}> = ({ preview, page = 1, basePath }) => {
  switch (preview.kind) {
    case 'docx':
      return <DocxRenderer binaryBase64={preview.binaryBase64} fallbackHtml={preview.fallbackHtml} />
    case 'pdf':
      return <PdfRenderer binaryBase64={preview.binaryBase64} />
    case 'spreadsheet':
      return <SpreadsheetRenderer sheets={preview.sheets} />
    case 'markdown':
      return <MarkdownRenderer text={preview.text} basePath={basePath} />
    case 'pptx':
      return <PptxRenderer slides={preview.slides} page={page} basePath={basePath} />
    case 'html':
      return <HtmlRenderer html={preview.html} />
    case 'code':
      return <CodeTextRenderer text={preview.text} language={preview.language} />
    case 'fallback':
    default:
      return <div className="notice amber">{preview.reason}</div>
  }
}
