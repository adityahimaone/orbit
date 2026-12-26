/**
 * Sanitizes untrusted email HTML and wraps it in a locked-down srcDoc document
 * for rendering inside a sandboxed iframe (no scripts, no same-origin, no remote tracking pixels).
 */

const FORBIDDEN_TAGS = new Set([
  'script', 'iframe', 'object', 'embed', 'applet', 'form', 'input', 'textarea',
  'select', 'button', 'meta', 'base', 'link', 'noscript', 'template', 'audio',
  'video', 'source', 'track', 'canvas', 'math', 'svg', 'frame', 'frameset',
])

const SAFE_HREF = /^(https?:|mailto:|#)/i
const SAFE_DATA_IMAGE = /^data:image\/(png|jpe?g|gif|webp|avif);base64,/i
const REMOTE_URL = /url\s*\(\s*['"]?\s*(?:https?:|\/\/|data:(?!image\/(?:png|jpe?g|gif|webp|avif);base64,))[^)]*\)/gi

function sanitizeCss(css: string): string {
  return css
    .replace(/@import[^;]*;?/gi, '')
    .replace(REMOTE_URL, 'none')
    .replace(/expression\s*\([^)]*\)/gi, '')
    .replace(/behavior\s*:[^;"]*;?/gi, '')
}

function isTrackingPixel(el: Element): boolean {
  const w = Number(el.getAttribute('width'))
  const h = Number(el.getAttribute('height'))
  return (w > 0 && w <= 3) || (h > 0 && h <= 3)
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** Pure-string fallback sanitizer when DOMParser is not available (e.g. non-DOM tests). */
export function sanitizeEmailHtmlString(raw: string): { bodyHtml: string; styles: string; blockedImages: number } {
  let blockedImages = 0
  let s = raw
  // Extract and sanitize <style> blocks
  const styleParts: string[] = []
  s = s.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (_, css: string) => {
    styleParts.push(sanitizeCss(css))
    return ''
  })
  // Remove forbidden tag pairs and self-closing tags
  for (const tag of FORBIDDEN_TAGS) {
    s = s.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, 'gi'), '')
    s = s.replace(new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi'), '')
  }
  // Extract body if full document
  const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(s)
  if (bodyMatch) s = bodyMatch[1]
  // Strip event handlers
  s = s.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
  // Strip javascript:/vbscript: hrefs
  s = s.replace(/\shref\s*=\s*(?:"\s*(?:javascript|vbscript|data):[^"]*"|'\s*(?:javascript|vbscript|data):[^']*')/gi, '')
  // Strip remote img src
  s = s.replace(/<img\b([^>]*)>/gi, (_match, attrs: string) => {
    const srcMatch = /\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs)
    const src = (srcMatch?.[1] ?? srcMatch?.[2] ?? '').trim()
    if (src && !SAFE_DATA_IMAGE.test(src)) {
      blockedImages++
      const altMatch = /\salt\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs)
      const alt = (altMatch?.[1] ?? altMatch?.[2] ?? '').trim()
      return alt ? `<span class="orbit-img-alt">[${escapeHtml(alt)}]</span>` : ''
    }
    return `<img${attrs.replace(/\ssrcset\s*=\s*(?:"[^"]*"|'[^']*')/gi, '')}>`
  })
  // Sanitize inline style attributes
  s = s.replace(/\sstyle\s*=\s*"([^"]*)"/gi, (_, css: string) => ` style="${sanitizeCss(css)}"`)
  s = s.replace(/\sstyle\s*=\s*'([^']*)'/gi, (_, css: string) => ` style='${sanitizeCss(css)}'`)
  // Add target="_blank" rel="noopener noreferrer" to anchors
  s = s.replace(/<a\b(?![^>]*\btarget=)([^>]*)>/gi, '<a target="_blank" rel="noopener noreferrer"$1>')
  return { bodyHtml: s, styles: styleParts.join('\n'), blockedImages }
}

/** Sanitizes email HTML using the browser's DOMParser when available, with a pure-string fallback. */
export function sanitizeEmailHtml(raw: string): { bodyHtml: string; styles: string; blockedImages: number } {
  if (typeof DOMParser === 'undefined') return sanitizeEmailHtmlString(raw)

  const doc = new DOMParser().parseFromString(raw, 'text/html')
  let blockedImages = 0
  const styleParts: string[] = []

  // Collect and sanitize <style> elements
  for (const styleEl of [...doc.querySelectorAll('style')]) {
    const css = sanitizeCss(styleEl.textContent ?? '')
    if (css.trim()) styleParts.push(css)
    styleEl.remove()
  }

  // Remove all forbidden elements
  for (const tag of FORBIDDEN_TAGS) {
    for (const el of [...doc.querySelectorAll(tag)]) el.remove()
  }

  // Walk remaining elements in body
  const walk = (root: Element) => {
    for (const el of [...root.children]) {
      const tag = el.tagName.toLowerCase()
      if (FORBIDDEN_TAGS.has(tag)) {
        el.remove()
        continue
      }

      // Sanitize attributes
      for (const attr of [...el.attributes]) {
        const name = attr.name.toLowerCase()
        if (name.startsWith('on') || name === 'srcdoc' || name === 'srcset' || name === 'background' || name === 'formaction' || name === 'xlink:href') {
          el.removeAttribute(attr.name)
          continue
        }
        if (name === 'style') {
          el.setAttribute('style', sanitizeCss(attr.value))
          continue
        }
        if (name === 'href') {
          const val = attr.value.trim()
          if (!SAFE_HREF.test(val)) {
            el.removeAttribute('href')
          } else if (tag === 'a') {
            el.setAttribute('target', '_blank')
            el.setAttribute('rel', 'noopener noreferrer')
          }
        }
      }

      if (tag === 'img') {
        const src = (el.getAttribute('src') ?? '').trim()
        if (!src || !SAFE_DATA_IMAGE.test(src)) {
          if (src) blockedImages++
          const alt = (el.getAttribute('alt') ?? '').trim()
          if (alt && !isTrackingPixel(el)) {
            const span = doc.createElement('span')
            span.className = 'orbit-img-alt'
            span.textContent = `[${alt}]`
            el.replaceWith(span)
          } else {
            el.remove()
          }
          continue
        }
      }

      walk(el)
    }
  }

  if (doc.body) walk(doc.body)
  return { bodyHtml: doc.body?.innerHTML ?? '', styles: styleParts.join('\n'), blockedImages }
}

const BASE_CSS = `
*,*::before,*::after{box-sizing:border-box}
html,body{margin:0;padding:0;background:#ffffff;color:#14171f;font:400 14px/1.6 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;word-break:break-word;overflow-wrap:anywhere}
body{padding:20px 24px}
img{max-width:100%!important;height:auto!important}
table{max-width:100%!important}
pre,code{white-space:pre-wrap;word-break:break-word;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px}
a{color:#2c4cfd;text-decoration-thickness:1px;text-underline-offset:2px}
blockquote{margin:12px 0;padding:4px 0 4px 14px;border-left:3px solid #d4d8e4;color:#4c505e}
hr{border:0;border-top:1px solid #e4e7f0;margin:16px 0}
.orbit-img-alt{display:inline-block;padding:2px 8px;border-radius:6px;background:#f2f4f9;color:#555a6a;font-size:12px;border:1px solid #e0e3ec}
`

export function prepareEmailDocument(raw: string): { srcDoc: string; blockedImages: number } {
  const { bodyHtml, styles, blockedImages } = sanitizeEmailHtml(raw)
  const srcDoc = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src 'none';"><style>${BASE_CSS}${styles ? `\n${styles}` : ''}</style></head><body>${bodyHtml}</body></html>`
  return { srcDoc, blockedImages }
}
