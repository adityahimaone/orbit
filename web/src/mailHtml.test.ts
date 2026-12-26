import { describe, expect, it } from 'vitest'
import { prepareEmailDocument, sanitizeEmailHtmlString } from './mailHtml'

describe('email HTML sanitizer', () => {
  it('strips scripts, iframes, forms, event handlers and javascript links', () => {
    const dirty = `
      <div>
        <script>alert(1)</script>
        <iframe src="https://evil.example"></iframe>
        <form action="https://evil.example"><input name="x"><button>Go</button></form>
        <a href="javascript:alert(1)" onclick="steal()">Click</a>
        <p onmouseover="bad()">Hello <strong>world</strong></p>
      </div>
    `
    const { bodyHtml } = sanitizeEmailHtmlString(dirty)
    expect(bodyHtml).not.toContain('<script')
    expect(bodyHtml).not.toContain('<iframe')
    expect(bodyHtml).not.toContain('<form')
    expect(bodyHtml).not.toContain('onclick')
    expect(bodyHtml).not.toContain('onmouseover')
    expect(bodyHtml).not.toContain('javascript:')
    expect(bodyHtml).toContain('<strong>world</strong>')
  })

  it('blocks remote images and counts them while preserving safe data images', () => {
    const html = `
      <p>
        <img src="https://tracker.example/pixel.gif" alt="">
        <img src="https://cdn.example/banner.png" alt="Product banner">
        <img src="data:image/png;base64,iVBORw0KGgo=" alt="Inline">
      </p>
    `
    const { bodyHtml, blockedImages } = sanitizeEmailHtmlString(html)
    expect(blockedImages).toBe(2)
    expect(bodyHtml).not.toContain('tracker.example')
    expect(bodyHtml).not.toContain('cdn.example')
    expect(bodyHtml).toContain('[Product banner]')
    expect(bodyHtml).toContain('data:image/png;base64,iVBORw0KGgo=')
  })

  it('strips @import and remote url() from styles and adds safe link targets', () => {
    const html = `<style>@import url("https://evil.example/a.css"); body { background: url("https://evil.example/bg.png"); color: #111; }</style><a href="https://example.com">Open</a>`
    const { srcDoc } = prepareEmailDocument(html)
    expect(srcDoc).not.toContain('@import')
    expect(srcDoc).not.toContain('evil.example')
    expect(srcDoc).toContain('color: #111')
    expect(srcDoc).toContain('target="_blank"')
    expect(srcDoc).toContain('rel="noopener noreferrer"')
    expect(srcDoc).toContain("default-src 'none'")
  })
})
