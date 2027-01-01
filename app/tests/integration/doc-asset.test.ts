import { describe, expect, it } from 'vitest'
import { resolveDocAssetRequest } from '../../src/main/doc-asset'
import { resolveMarkdownAssetUrl } from '../../src/renderer/lib/docasset-url'

describe('resolveDocAssetRequest', () => {
  const roots = ['/data/产品资料']
  it('serves whitelisted assets under mounted roots', () => {
    const url = `docasset://asset/${encodeURIComponent('/data/产品资料/img/架构图.png')}`
    const res = resolveDocAssetRequest(url, roots)
    expect(res.ok).toBe(true)
    if (res.ok) expect(res.mime).toBe('image/png')
    const pptx = resolveDocAssetRequest(
      `docasset://asset/${encodeURIComponent('/data/产品资料/方案.pptx')}`,
      roots
    )
    expect(pptx.ok).toBe(true)
    if (pptx.ok) expect(pptx.mime).toContain('presentationml')
  })

  it('blocks traversal outside mounted roots', () => {
    const url = `docasset://asset/${encodeURIComponent('/data/产品资料/../secret/key.png')}`
    const res = resolveDocAssetRequest(url, roots)
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.status).toBe(403)
  })

  it('blocks non-whitelisted extensions and foreign protocols', () => {
    expect(
      resolveDocAssetRequest(`docasset://asset/${encodeURIComponent('/data/产品资料/x.exe')}`, roots)
    ).toMatchObject({ ok: false, status: 403 })
    expect(resolveDocAssetRequest('file:///etc/passwd', roots)).toMatchObject({ ok: false, status: 400 })
    expect(
      resolveDocAssetRequest(`docasset://evil/${encodeURIComponent('/data/产品资料/a.png')}`, roots)
    ).toMatchObject({ ok: false, status: 400 })
  })
})

describe('resolveMarkdownAssetUrl', () => {
  const base = '/data/产品资料/docs/方案.md'
  it('rewrites relative and absolute local images against the document directory', () => {
    expect(resolveMarkdownAssetUrl('./img/a.png', base))
      .toBe(`docasset://asset/${encodeURIComponent('/data/产品资料/docs/img/a.png')}`)
    expect(resolveMarkdownAssetUrl('img/b.jpg', base))
      .toBe(`docasset://asset/${encodeURIComponent('/data/产品资料/docs/img/b.jpg')}`)
    expect(resolveMarkdownAssetUrl('../c.webp', base))
      .toBe(`docasset://asset/${encodeURIComponent('/data/产品资料/c.webp')}`)
    expect(resolveMarkdownAssetUrl('/abs/d.png', base))
      .toBe(`docasset://asset/${encodeURIComponent('/abs/d.png')}`)
  })

  it('passes through external, data, anchor and non-image references', () => {
    expect(resolveMarkdownAssetUrl('https://x.com/a.png', base)).toBe('https://x.com/a.png')
    expect(resolveMarkdownAssetUrl('data:image/png;base64,xxx', base)).toBe('data:image/png;base64,xxx')
    expect(resolveMarkdownAssetUrl('#section', base)).toBe('#section')
    expect(resolveMarkdownAssetUrl('./notes.txt', base)).toBe('./notes.txt')
    expect(resolveMarkdownAssetUrl('./a.png', undefined)).toBe('./a.png')
  })
})
