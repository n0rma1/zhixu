import PptxGenJS from 'pptxgenjs'
import type { PptSlide, PptThemeId } from '../../shared/types/domain'

export interface PptThemePalette {
  id: PptThemeId
  bg: string
  bg2: string
  card: string
  soft: string
  accent: string
  accent2: string
  ink: string
  muted: string
}

export const PPT_THEMES: Record<PptThemeId, PptThemePalette> = {
  navy: {
    id: 'navy',
    bg: '#0c1e3a',
    bg2: '#163460',
    card: '#ffffff',
    soft: '#f0f5ff',
    accent: '#2563eb',
    accent2: '#0ea5e9',
    ink: '#0f172a',
    muted: '#475569'
  },
  indigo: {
    id: 'indigo',
    bg: '#0f172a',
    bg2: '#1e1b4b',
    card: '#ffffff',
    soft: '#eef2ff',
    accent: '#4f46e5',
    accent2: '#06b6d4',
    ink: '#0f172a',
    muted: '#475569'
  },
  minimal: {
    id: 'minimal',
    bg: '#f8fafc',
    bg2: '#e2e8f0',
    card: '#ffffff',
    soft: '#f1f5f9',
    accent: '#1d4ed8',
    accent2: '#0d9488',
    ink: '#0f172a',
    muted: '#475569'
  }
}

function escXml(s: string): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] || c
  )
}

function hexNoHash(color: string): string {
  return color.replace(/^#/, '')
}

// 16:9 Coordinate mapping: 960x540 logical SVG px -> 13.333x7.5 in PPTX
const PX_TO_IN = 13.333 / 960
const px = (v: number): number => Number((v * PX_TO_IN).toFixed(4))

/**
 * Generates deterministic 16:9 vector SVG for real-time studio preview and SVG export.
 */
export function renderSlideSvg(
  slide: PptSlide,
  idx: number,
  total: number,
  theme: PptThemeId = 'navy'
): string {
  const pal = PPT_THEMES[theme] || PPT_THEMES.navy
  const bullets = (slide.bullets || []).slice(0, 4)

  if (slide.layout === 'cover') {
    const fg = theme === 'minimal' ? '#0f172a' : '#ffffff'
    const subFg = theme === 'minimal' ? '#475569' : '#cbd5e1'
    return `<svg viewBox="0 0 960 540" xmlns="http://www.w3.org/2000/svg">
  <defs><linearGradient id="pbg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${pal.bg}"/><stop offset="100%" stop-color="${pal.bg2}"/></linearGradient></defs>
  <rect width="960" height="540" fill="url(#pbg)"/>
  <circle cx="840" cy="110" r="170" fill="${pal.accent}" opacity="0.18"/>
  <circle cx="790" cy="440" r="130" fill="${pal.accent2}" opacity="0.15"/>
  <rect x="64" y="84" width="180" height="28" rx="14" fill="${pal.accent}" opacity="0.92"/>
  <text x="80" y="103" fill="#ffffff" font-size="13" font-weight="600">ppt-master · 16:9 原生矢量</text>
  <text x="64" y="195" fill="${fg}" font-size="34" font-weight="700">${escXml(slide.title.slice(0, 26))}</text>
  <text x="64" y="242" fill="${subFg}" font-size="17">${escXml((slide.sub || '').slice(0, 48))}</text>
  <line x1="64" y1="278" x2="260" y2="278" stroke="${pal.accent2}" stroke-width="4"/>
  ${bullets.map((b, i) => `<text x="64" y="${330 + i * 36}" fill="${subFg}" font-size="15">▪  ${escXml(b)}</text>`).join('\n  ')}
  <text x="64" y="505" fill="${subFg}" font-size="12" opacity="0.8">知序 Desktop · SVG → DrawingML 原生可编辑演示稿</text>
</svg>`
  }

  const headBg = theme === 'minimal' ? '#f8fafc' : pal.bg
  const headFg = theme === 'minimal' ? pal.ink : '#ffffff'
  let bodySvg = ''

  if (slide.layout === 'arch') {
    bodySvg = bullets
      .map((b, i) => {
        const y = 148 + i * 86
        const parts = b.split('：')
        return `<rect x="54" y="${y}" width="852" height="68" rx="10" fill="${i % 2 === 0 ? pal.soft : '#ffffff'}" stroke="#cbd5e1" stroke-width="1.2"/>
  <rect x="54" y="${y}" width="142" height="68" rx="10" fill="${i === 0 ? pal.accent : i === 1 ? pal.accent2 : '#334155'}"/>
  <text x="125" y="${y + 40}" text-anchor="middle" fill="#ffffff" font-size="15" font-weight="700">${escXml(parts[0] || `分层${i + 1}`)}</text>
  <text x="218" y="${y + 40}" fill="${pal.ink}" font-size="15">${escXml((parts[1] || b).slice(0, 48))}</text>`
      })
      .join('\n  ')
  } else if (slide.layout === 'timeline') {
    bodySvg =
      `<line x1="90" y1="205" x2="870" y2="205" stroke="${pal.accent}" stroke-width="4"/>\n  ` +
      bullets
        .map((b, i) => {
          const x = 58 + i * 218
          const parts = b.split('：')
          const detail = parts[1] || b
          return `<circle cx="${x + 95}" cy="205" r="14" fill="${pal.accent}" stroke="#ffffff" stroke-width="3"/>
  <text x="${x + 95}" y="176" text-anchor="middle" fill="${pal.accent}" font-size="14" font-weight="700">${escXml((parts[0] || `阶段${i + 1}`).slice(0, 12))}</text>
  <rect x="${x}" y="236" width="194" height="220" rx="10" fill="${pal.soft}" stroke="#cbd5e1"/>
  <text x="${x + 14}" y="272" fill="${pal.ink}" font-size="13.5" font-weight="600">${escXml(detail.slice(0, 13))}</text>
  <text x="${x + 14}" y="302" fill="${pal.muted}" font-size="12.5">${escXml(detail.slice(13, 28))}</text>
  <text x="${x + 14}" y="330" fill="${pal.muted}" font-size="12.5">${escXml(detail.slice(28, 44))}</text>`
        })
        .join('\n  ')
  } else {
    bodySvg = bullets
      .map((b, i) => {
        const col = i % 2
        const row = Math.floor(i / 2)
        const x = 54 + col * 436
        const y = 152 + row * 168
        const parts = b.split('：')
        const detail = parts[1] || b
        return `<rect x="${x}" y="${y}" width="416" height="146" rx="12" fill="${pal.soft}" stroke="#cbd5e1" stroke-width="1.2"/>
  <rect x="${x}" y="${y}" width="7" height="146" rx="3" fill="${col === 0 ? pal.accent : pal.accent2}"/>
  <text x="${x + 24}" y="${y + 38}" fill="${pal.accent}" font-size="16" font-weight="700">${escXml((parts[0] || `要点 0${i + 1}`).slice(0, 22))}</text>
  <text x="${x + 24}" y="${y + 76}" fill="${pal.ink}" font-size="14">${escXml(detail.slice(0, 26))}</text>
  <text x="${x + 24}" y="${y + 104}" fill="${pal.muted}" font-size="13.5">${escXml(detail.slice(26, 54))}</text>`
      })
      .join('\n  ')
  }

  return `<svg viewBox="0 0 960 540" xmlns="http://www.w3.org/2000/svg">
  <rect width="960" height="540" fill="#ffffff"/>
  <rect width="960" height="114" fill="${headBg}"/>
  <text x="54" y="54" fill="${headFg}" font-size="25" font-weight="700">${escXml(slide.title.slice(0, 32))}</text>
  <text x="54" y="88" fill="${theme === 'minimal' ? pal.muted : '#cbd5e1'}" font-size="14">${escXml((slide.sub || '').slice(0, 62))}</text>
  ${bodySvg}
  <line x1="54" y1="498" x2="906" y2="498" stroke="#e2e8f0"/>
  <text x="54" y="520" fill="#64748b" font-size="11.5">ppt-master Skill · SVG → 原生 DrawingML 可编辑对象</text>
  <text x="906" y="520" text-anchor="end" fill="#64748b" font-size="12" font-weight="600">${idx + 1} / ${total}</text>
</svg>`
}

/**
 * Compiles structured slides (same Design Spec & 960x540 coordinates as SVG preview)
 * into a 100% natively editable DrawingML .pptx Buffer via pptxgenjs.
 * Every text block, card, accent bar, circle node, line, and speaker note is native PowerPoint XML.
 */
export async function compileSlidesToPptxBuffer(input: {
  title: string
  slides: PptSlide[]
  theme?: PptThemeId
  includeNotes?: boolean
}): Promise<Buffer> {
  const pal = PPT_THEMES[input.theme || 'navy'] || PPT_THEMES.navy
  const pptx = new PptxGenJS()
  pptx.layout = 'LAYOUT_WIDE' // 13.333 in x 7.5 in (16:9)
  pptx.author = 'Zhixu Desktop (ppt-master Skill)'
  pptx.title = input.title

  const fontFace = 'Microsoft YaHei'
  const total = input.slides.length

  input.slides.forEach((s, idx) => {
    const slide = pptx.addSlide()
    const bullets = (s.bullets || []).slice(0, 4)

    if (s.layout === 'cover') {
      slide.background = { color: hexNoHash(pal.bg) }
      const fg = pal.id === 'minimal' ? '0F172A' : 'FFFFFF'
      const subFg = pal.id === 'minimal' ? '475569' : 'CBD5E1'

      // Decorative translucent circles (native ellipse shapes)
      slide.addShape(pptx.ShapeType.ellipse, {
        x: px(670),
        y: px(-60),
        w: px(340),
        h: px(340),
        fill: { color: hexNoHash(pal.accent), transparency: 82 },
        line: { type: 'none' }
      })
      slide.addShape(pptx.ShapeType.ellipse, {
        x: px(660),
        y: px(310),
        w: px(260),
        h: px(260),
        fill: { color: hexNoHash(pal.accent2), transparency: 85 },
        line: { type: 'none' }
      })

      // Badge pill
      slide.addShape(pptx.ShapeType.roundRect, {
        x: px(64),
        y: px(84),
        w: px(210),
        h: px(30),
        rectRadius: 0.4,
        fill: { color: hexNoHash(pal.accent) },
        line: { type: 'none' }
      })
      slide.addText('ppt-master · 16:9 原生矢量', {
        x: px(64),
        y: px(84),
        w: px(210),
        h: px(30),
        fontFace,
        fontSize: 10,
        bold: true,
        color: 'FFFFFF',
        align: 'center',
        valign: 'middle'
      })

      slide.addText(s.title, {
        x: px(64),
        y: px(150),
        w: px(820),
        h: px(68),
        fontFace,
        fontSize: 26,
        bold: true,
        color: fg
      })

      if (s.sub) {
        slide.addText(s.sub, {
          x: px(64),
          y: px(222),
          w: px(820),
          h: px(36),
          fontFace,
          fontSize: 13,
          color: subFg
        })
      }

      slide.addShape(pptx.ShapeType.line, {
        x: px(64),
        y: px(278),
        w: px(196),
        h: 0,
        line: { color: hexNoHash(pal.accent2), width: 3 }
      })

      if (bullets.length > 0) {
        slide.addText(
          bullets.map((b) => ({ text: `▪  ${b}\n`, options: { fontSize: 12, color: subFg } })),
          {
            x: px(64),
            y: px(304),
            w: px(800),
            h: px(170),
            fontFace,
            valign: 'top',
            paraSpaceAfter: 8
          }
        )
      }

      slide.addText('知序 Desktop · SVG → DrawingML 原生可编辑演示稿', {
        x: px(64),
        y: px(492),
        w: px(600),
        h: px(24),
        fontFace,
        fontSize: 9,
        color: subFg
      })
    } else {
      slide.background = { color: 'FFFFFF' }
      const headBg = pal.id === 'minimal' ? 'F8FAFC' : hexNoHash(pal.bg)
      const headFg = pal.id === 'minimal' ? hexNoHash(pal.ink) : 'FFFFFF'
      const subFg = pal.id === 'minimal' ? hexNoHash(pal.muted) : 'CBD5E1'

      // Header bar
      slide.addShape(pptx.ShapeType.rect, {
        x: 0,
        y: 0,
        w: px(960),
        h: px(114),
        fill: { color: headBg },
        line: { type: 'none' }
      })
      slide.addText(s.title, {
        x: px(54),
        y: px(20),
        w: px(852),
        h: px(42),
        fontFace,
        fontSize: 19,
        bold: true,
        color: headFg
      })
      if (s.sub) {
        slide.addText(s.sub, {
          x: px(54),
          y: px(66),
          w: px(852),
          h: px(30),
          fontFace,
          fontSize: 11,
          color: subFg
        })
      }

      if (s.layout === 'arch') {
        bullets.forEach((b, i) => {
          const y = 148 + i * 86
          const parts = b.split('：')
          const label = parts[0] || `分层 ${i + 1}`
          const desc = parts[1] || b
          slide.addShape(pptx.ShapeType.roundRect, {
            x: px(54),
            y: px(y),
            w: px(852),
            h: px(68),
            rectRadius: 0.12,
            fill: { color: i % 2 === 0 ? hexNoHash(pal.soft) : 'FFFFFF' },
            line: { color: 'CBD5E1', width: 1 }
          })
          slide.addShape(pptx.ShapeType.roundRect, {
            x: px(54),
            y: px(y),
            w: px(142),
            h: px(68),
            rectRadius: 0.12,
            fill: {
              color: i === 0 ? hexNoHash(pal.accent) : i === 1 ? hexNoHash(pal.accent2) : '334155'
            },
            line: { type: 'none' }
          })
          slide.addText(label, {
            x: px(54),
            y: px(y),
            w: px(142),
            h: px(68),
            fontFace,
            fontSize: 11.5,
            bold: true,
            color: 'FFFFFF',
            align: 'center',
            valign: 'middle'
          })
          slide.addText(desc, {
            x: px(214),
            y: px(y),
            w: px(676),
            h: px(68),
            fontFace,
            fontSize: 11.5,
            color: hexNoHash(pal.ink),
            valign: 'middle'
          })
        })
      } else if (s.layout === 'timeline') {
        slide.addShape(pptx.ShapeType.line, {
          x: px(90),
          y: px(205),
          w: px(780),
          h: 0,
          line: { color: hexNoHash(pal.accent), width: 3 }
        })
        bullets.forEach((b, i) => {
          const x = 58 + i * 218
          const parts = b.split('：')
          const head = parts[0] || `阶段 ${i + 1}`
          const desc = parts[1] || b
          slide.addShape(pptx.ShapeType.ellipse, {
            x: px(x + 81),
            y: px(191),
            w: px(28),
            h: px(28),
            fill: { color: hexNoHash(pal.accent) },
            line: { color: 'FFFFFF', width: 2 }
          })
          slide.addText(head, {
            x: px(x),
            y: px(152),
            w: px(194),
            h: px(28),
            fontFace,
            fontSize: 11,
            bold: true,
            color: hexNoHash(pal.accent),
            align: 'center'
          })
          slide.addShape(pptx.ShapeType.roundRect, {
            x: px(x),
            y: px(236),
            w: px(194),
            h: px(220),
            rectRadius: 0.08,
            fill: { color: hexNoHash(pal.soft) },
            line: { color: 'CBD5E1', width: 1 }
          })
          slide.addText(desc, {
            x: px(x + 12),
            y: px(248),
            w: px(170),
            h: px(196),
            fontFace,
            fontSize: 10.5,
            color: hexNoHash(pal.ink),
            valign: 'top'
          })
        })
      } else {
        // cards / kpi 2x2 grid
        bullets.forEach((b, i) => {
          const col = i % 2
          const row = Math.floor(i / 2)
          const x = 54 + col * 436
          const y = 152 + row * 168
          const parts = b.split('：')
          const head = parts[0] || `要点 0${i + 1}`
          const desc = parts[1] || b
          slide.addShape(pptx.ShapeType.roundRect, {
            x: px(x),
            y: px(y),
            w: px(416),
            h: px(146),
            rectRadius: 0.08,
            fill: { color: hexNoHash(pal.soft) },
            line: { color: 'CBD5E1', width: 1 }
          })
          slide.addShape(pptx.ShapeType.rect, {
            x: px(x),
            y: px(y),
            w: px(7),
            h: px(146),
            fill: { color: col === 0 ? hexNoHash(pal.accent) : hexNoHash(pal.accent2) },
            line: { type: 'none' }
          })
          slide.addText(head, {
            x: px(x + 22),
            y: px(y + 14),
            w: px(380),
            h: px(32),
            fontFace,
            fontSize: 12.5,
            bold: true,
            color: hexNoHash(pal.accent)
          })
          slide.addText(desc, {
            x: px(x + 22),
            y: px(y + 52),
            w: px(380),
            h: px(82),
            fontFace,
            fontSize: 11,
            color: hexNoHash(pal.ink),
            valign: 'top'
          })
        })
      }

      // Footer
      slide.addShape(pptx.ShapeType.line, {
        x: px(54),
        y: px(498),
        w: px(852),
        h: 0,
        line: { color: 'E2E8F0', width: 1 }
      })
      slide.addText('ppt-master Skill · SVG → 原生 DrawingML 可编辑对象', {
        x: px(54),
        y: px(504),
        w: px(600),
        h: px(24),
        fontFace,
        fontSize: 9,
        color: '64748B'
      })
      slide.addText(`${idx + 1} / ${total}`, {
        x: px(780),
        y: px(504),
        w: px(126),
        h: px(24),
        fontFace,
        fontSize: 9.5,
        bold: true,
        color: '64748B',
        align: 'right'
      })
    }

    if (input.includeNotes !== false && s.note) {
      slide.addNotes(s.note)
    }
  })

  const buf = (await pptx.write({ outputType: 'nodebuffer' })) as Buffer
  return buf
}
