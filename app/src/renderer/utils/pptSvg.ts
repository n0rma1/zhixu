import type { PptSlide, PptThemeId } from '@shared/types/domain'

function escXml(s: string): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] || c
  )
}

export function renderPptSlideSvg(
  slide: PptSlide,
  idx: number,
  total: number,
  theme: PptThemeId = 'navy'
): string {
  const pal =
    theme === 'indigo'
      ? { bg: '#0f172a', bg2: '#1e1b4b', soft: '#eef2ff', accent: '#4f46e5', accent2: '#06b6d4', ink: '#0f172a', muted: '#475569' }
      : theme === 'minimal'
        ? { bg: '#f8fafc', bg2: '#e2e8f0', soft: '#f1f5f9', accent: '#1d4ed8', accent2: '#0d9488', ink: '#0f172a', muted: '#475569' }
        : { bg: '#0c1e3a', bg2: '#163460', soft: '#f0f5ff', accent: '#2563eb', accent2: '#0ea5e9', ink: '#0f172a', muted: '#475569' }

  const bullets = (slide.bullets || []).slice(0, 4)

  if (slide.layout === 'cover') {
    const fg = theme === 'minimal' ? '#0f172a' : '#ffffff'
    const subFg = theme === 'minimal' ? '#475569' : '#cbd5e1'
    return `<svg viewBox="0 0 960 540" xmlns="http://www.w3.org/2000/svg">
      <defs><linearGradient id="pbg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${pal.bg}"/><stop offset="100%" stop-color="${pal.bg2}"/></linearGradient></defs>
      <rect width="960" height="540" fill="url(#pbg)"/>
      <circle cx="840" cy="110" r="170" fill="${pal.accent}" opacity="0.18"/>
      <circle cx="790" cy="440" r="130" fill="${pal.accent2}" opacity="0.15"/>
      <rect x="64" y="84" width="180" height="28" rx="14" fill="${pal.accent}" opacity="0.9"/>
      <text x="80" y="103" fill="#fff" font-size="13" font-weight="600">ppt-master · 16:9 原生矢量</text>
      <text x="64" y="195" fill="${fg}" font-size="34" font-weight="700">${escXml(slide.title.slice(0, 26))}</text>
      <text x="64" y="242" fill="${subFg}" font-size="17">${escXml((slide.sub || '').slice(0, 48))}</text>
      <line x1="64" y1="278" x2="260" y2="278" stroke="${pal.accent2}" stroke-width="4"/>
      ${bullets.map((b, i) => `<text x="64" y="${330 + i * 36}" fill="${subFg}" font-size="15">▪  ${escXml(b)}</text>`).join('')}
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
          <text x="125" y="${y + 40}" text-anchor="middle" fill="#fff" font-size="15" font-weight="700">${escXml(parts[0] || `分层${i + 1}`)}</text>
          <text x="218" y="${y + 40}" fill="${pal.ink}" font-size="15">${escXml((parts[1] || b).slice(0, 46))}</text>`
      })
      .join('')
  } else if (slide.layout === 'timeline') {
    bodySvg =
      `<line x1="90" y1="205" x2="870" y2="205" stroke="${pal.accent}" stroke-width="4"/>` +
      bullets
        .map((b, i) => {
          const x = 58 + i * 218
          const parts = b.split('：')
          const detail = parts[1] || b
          return `<circle cx="${x + 95}" cy="205" r="14" fill="${pal.accent}" stroke="#fff" stroke-width="3"/>
            <text x="${x + 95}" y="176" text-anchor="middle" fill="${pal.accent}" font-size="14" font-weight="700">${escXml((parts[0] || `阶段${i + 1}`).slice(0, 12))}</text>
            <rect x="${x}" y="236" width="194" height="220" rx="10" fill="${pal.soft}" stroke="#cbd5e1"/>
            <text x="${x + 14}" y="272" fill="${pal.ink}" font-size="13.5" font-weight="600">${escXml(detail.slice(0, 13))}</text>
            <text x="${x + 14}" y="302" fill="${pal.muted}" font-size="12.5">${escXml(detail.slice(13, 28))}</text>
            <text x="${x + 14}" y="330" fill="${pal.muted}" font-size="12.5">${escXml(detail.slice(28, 44))}</text>`
        })
        .join('')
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
          <text x="${x + 24}" y="${y + 76}" fill="${pal.ink}" font-size="14">${escXml(detail.slice(0, 25))}</text>
          <text x="${x + 24}" y="${y + 104}" fill="${pal.muted}" font-size="13.5">${escXml(detail.slice(25, 52))}</text>`
      })
      .join('')
  }

  return `<svg viewBox="0 0 960 540" xmlns="http://www.w3.org/2000/svg">
    <rect width="960" height="540" fill="#ffffff"/>
    <rect width="960" height="114" fill="${headBg}"/>
    <text x="54" y="54" fill="${headFg}" font-size="25" font-weight="700">${escXml(slide.title.slice(0, 30))}</text>
    <text x="54" y="88" fill="${theme === 'minimal' ? pal.muted : '#cbd5e1'}" font-size="14">${escXml((slide.sub || '').slice(0, 58))}</text>
    ${bodySvg}
    <line x1="54" y1="498" x2="906" y2="498" stroke="#e2e8f0"/>
    <text x="54" y="520" fill="#64748b" font-size="11.5">ppt-master Skill · SVG → 原生 DrawingML 可编辑对象</text>
    <text x="906" y="520" text-anchor="end" fill="#64748b" font-size="12" font-weight="600">${idx + 1} / ${total}</text>
  </svg>`
}
