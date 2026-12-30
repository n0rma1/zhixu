import type { DesensitizeSettings } from '../../shared/types/domain'

export interface MaskRule {
  original: string
  placeholder: string
}

/**
 * Reversible Desensitization Session with Streaming Unmasker.
 * Handles placeholder tokens split across arbitrary SSE chunk boundaries (e.g., "{{CLI" + "ENT_01}}").
 * SessionMap lives only in memory per request and is never persisted to disk.
 */
export class DesensitizationSession {
  private readonly forward = new Map<string, string>()
  private readonly reverse = new Map<string, string>()
  private counters: Record<string, number> = {}
  private streamBuffer = ''

  constructor(
    private readonly settings: DesensitizeSettings,
    private readonly extraClients: string[] = []
  ) {}

  private nextPlaceholder(category: string): string {
    const n = (this.counters[category] || 0) + 1
    this.counters[category] = n
    return `{{${category}_${String(n).padStart(2, '0')}}}`
  }

  private register(original: string, category: string): string {
    const trimmed = original.trim()
    if (!trimmed) return original
    const existing = this.forward.get(trimmed)
    if (existing) return existing
    const placeholder = this.nextPlaceholder(category)
    this.forward.set(trimmed, placeholder)
    this.reverse.set(placeholder, trimmed)
    return placeholder
  }

  maskText(input: string): string {
    if (!input) return input
    let text = input

    // 1. Custom dictionary entries (longest first to prevent partial overlap)
    const dictLines = (this.settings.customDict || '')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
    const dictKeys: Array<{ original: string; category: string }> = []
    for (const line of dictLines) {
      const idx = line.indexOf('=>')
      if (idx > 0) {
        const orig = line.slice(0, idx).trim()
        if (orig) dictKeys.push({ original: orig, category: 'DICT' })
      }
    }
    for (const c of this.extraClients) {
      if (c && c.trim().length >= 2) {
        dictKeys.push({ original: c.trim(), category: 'CLIENT' })
      }
    }
    dictKeys.sort((a, b) => b.original.length - a.original.length)

    for (const item of dictKeys) {
      if (text.includes(item.original)) {
        const ph = this.register(item.original, item.category)
        text = text.split(item.original).join(ph)
      }
    }

    // 2. Built-in regex entity masks
    if (this.settings.entities.phoneEmail) {
      text = text.replace(/\b1[3-9]\d{9}\b/g, (m) => this.register(m, 'PHONE'))
      text = text.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, (m) =>
        this.register(m, 'EMAIL')
      )
    }

    if (this.settings.entities.urlIp) {
      text = text.replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?\b/g, (m) =>
        this.register(m, 'IP')
      )
      text = text.replace(/https?:\/\/[^\s"'<>）)]+/g, (m) => this.register(m, 'URL'))
    }

    if (this.settings.entities.amount) {
      text = text.replace(/(?:¥|RMB|￥)\s?\d[\d,]*(?:\.\d+)?(?:\s*万)?/g, (m) =>
        this.register(m, 'AMOUNT')
      )
    }

    if (this.settings.entities.person) {
      text = text.replace(
        /[\u4e00-\u9fa5]{1,2}(?:总监|经理|主管|部长|总裁|总|先生|女士)/g,
        (m) => this.register(m, 'PERSON')
      )
    }

    return text
  }

  /**
   * Unmask a streaming chunk using a sliding window buffer so split placeholders
   * like "{{DICT" + "_01}}" are seamlessly reassembled and restored.
   */
  unmaskStreamChunk(delta: string): string {
    if (!delta) return ''
    this.streamBuffer += delta

    // Replace all complete placeholders currently in buffer
    let working = this.replaceAllComplete(this.streamBuffer)

    // Hold back any trailing incomplete "{{" or "{" that could start a placeholder
    const lastOpen = working.lastIndexOf('{{')
    if (lastOpen !== -1) {
      const tail = working.slice(lastOpen)
      // If tail has no closing "}}" and looks like a plausible placeholder prefix (<= 24 chars)
      if (!tail.includes('}}') && tail.length <= 24 && /^\{\{[A-Z0-9_]*$/.test(tail)) {
        this.streamBuffer = tail
        return working.slice(0, lastOpen)
      }
    } else if (working.endsWith('{')) {
      this.streamBuffer = '{'
      return working.slice(0, -1)
    }

    this.streamBuffer = ''
    return working
  }

  flushStream(): string {
    if (!this.streamBuffer) return ''
    const out = this.replaceAllComplete(this.streamBuffer)
    this.streamBuffer = ''
    return out
  }

  unmaskText(text: string): string {
    return this.replaceAllComplete(text)
  }

  getMaskMap(): MaskRule[] {
    return Array.from(this.forward.entries()).map(([original, placeholder]) => ({
      original,
      placeholder
    }))
  }

  private replaceAllComplete(text: string): string {
    if (this.reverse.size === 0) return text
    return text.replace(/\{\{[A-Z]+_\d{2}\}\}/g, (token) => this.reverse.get(token) ?? token)
  }
}
