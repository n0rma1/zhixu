import { describe, expect, it } from 'vitest'
import { DesensitizationSession } from '../../src/worker/models/desensitizer'

describe('DesensitizationSession (Streaming Mask & Unmask)', () => {
  const settings = {
    enabledForCloud: true,
    entities: {
      client: true,
      person: true,
      phoneEmail: true,
      amount: true,
      urlIp: true
    },
    customDict: '启航科技 => 某制造客户A\n陈总监 => 客户负责人'
  }

  it('masks sensitive entities reversibly before sending to cloud API', () => {
    const sess = new DesensitizationSession(settings, ['宏远制造'])
    const raw =
      '启航科技和宏远制造的陈总监（13812345678，chen@qihang.com）确认报价 ¥120,000，服务器 10.20.30.40:8080。'
    const masked = sess.maskText(raw)

    expect(masked).not.toContain('启航科技')
    expect(masked).not.toContain('宏远制造')
    expect(masked).not.toContain('陈总监')
    expect(masked).not.toContain('13812345678')
    expect(masked).not.toContain('chen@qihang.com')
    expect(masked).not.toContain('¥120,000')
    expect(masked).not.toContain('10.20.30.40:8080')
    expect(sess.unmaskText(masked)).toBe(raw)
  })

  it('accurately unmasks placeholders split across arbitrary SSE stream chunks', () => {
    const sess = new DesensitizationSession(settings)
    const raw = '结论：启航科技由陈总监确认方案。'
    const masked = sess.maskText(raw)

    // Split masked text into tiny 2-character chunks so every {{TOKEN_01}} is cut in the middle
    let restored = ''
    for (let i = 0; i < masked.length; i += 2) {
      restored += sess.unmaskStreamChunk(masked.slice(i, i + 2))
    }
    restored += sess.flushStream()

    expect(restored).toBe(raw)
  })
})
