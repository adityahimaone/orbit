/**
 * UI rules that fail CI:
 *  - native controls, tables and links are written only inside src/ui/
 *  - no title="" tooltips, no alert/confirm/prompt, no native date/time/colour inputs
 *  - no words written straight into components; they go through src/i18n
 */
import { describe, expect, it } from 'vitest'
import { parseSync } from 'vite'

const files = import.meta.glob(['./**/*.{ts,tsx}', '!./**/*.test.ts', '!./i18n/**'], { query: '?raw', eager: true, import: 'default' }) as Record<string, string>

// Allowed everywhere: form (submit and Enter key), canvas, svg, code, kbd and plain structure.
const NATIVE = new Set(['a', 'button', 'input', 'select', 'option', 'optgroup', 'textarea', 'dialog', 'details', 'summary', 'table', 'caption', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'progress', 'meter', 'fieldset', 'legend', 'label', 'datalist', 'menu', 'output', 'audio', 'video', 'iframe'])
const NATIVE_TYPES = new Set(['date', 'datetime-local', 'time', 'month', 'week', 'color', 'range', 'file'])
const TEXT_PROPS = new Set(['label', 'aria-label', 'aria-description', 'aria-roledescription', 'placeholder', 'title', 'lead', 'note', 'text', 'action', 'alt'])
// Names that are the same in every language.
const SAME = new Set(['Orbit', 'Ctrl K', 'English', 'Bahasa Indonesia', 'HTTP'])

const words = (s: string) => /\p{L}{2,}/u.test(s) && !SAME.has(s.trim())

type Node = { type?: string; [k: string]: any }
function walk(node: unknown, visit: (n: Node) => void) {
  if (Array.isArray(node)) return node.forEach((n) => walk(n, visit))
  if (!node || typeof node !== 'object') return
  if ((node as Node).type) visit(node as Node)
  Object.values(node).forEach((v) => walk(v, visit))
}

/** Literal text a JSX value can show, including both branches of a condition. */
function literals(n: Node | null | undefined): string[] {
  if (!n) return []
  if (n.type === 'Literal') return typeof n.value === 'string' ? [n.value] : []
  if (n.type === 'TemplateLiteral') return n.quasis.map((q: Node) => q.value.cooked)
  if (n.type === 'JSXExpressionContainer') return literals(n.expression)
  if (n.type === 'ConditionalExpression') return [...literals(n.consequent), ...literals(n.alternate)]
  if (n.type === 'LogicalExpression') return n.operator === '&&' ? literals(n.right) : [...literals(n.left), ...literals(n.right)]
  return []
}

export function check(path: string, source: string): string[] {
  const { program, errors } = parseSync(path, source)
  if (errors.length) return [`${path}: does not parse`]
  const inUi = path.startsWith('./ui/')
  const out: string[] = []
  const report = (n: Node, what: string) => out.push(`${path}:${source.slice(0, n.start).split('\n').length} ${what}`)
  walk(program, (n) => {
    if (n.type === 'JSXOpeningElement' && n.name.type === 'JSXIdentifier' && /^[a-z]/.test(n.name.name)) {
      const tag = n.name.name
      if (!inUi && NATIVE.has(tag)) report(n, `native <${tag}>: use a component from src/ui`)
      for (const a of n.attributes) {
        if (a.type !== 'JSXAttribute') continue
        if (a.name.name === 'title') report(a, 'title attribute: use Tip from src/ui/tooltip')
        if (a.name.name === 'type' && literals(a.value).some((v) => NATIVE_TYPES.has(v))) report(a, 'native picker input')
      }
    }
    if (n.type === 'JSXText' && words(n.value)) report(n, `hardcoded text "${n.value.trim()}"`)
    if ((n.type === 'JSXElement' || n.type === 'JSXFragment') && n.children) {
      for (const c of n.children) if (c.type === 'JSXExpressionContainer' && literals(c).some(words)) report(c, `hardcoded text "${literals(c).join(' ')}"`)
    }
    if (n.type === 'JSXAttribute' && TEXT_PROPS.has(n.name.name) && literals(n.value).some(words)) report(n, `hardcoded ${n.name.name} "${literals(n.value).join(' ')}"`)
    if (n.type === 'CallExpression') {
      const callee = n.callee
      const name = callee.type === 'Identifier' ? callee.name : callee.type !== 'MemberExpression' ? '' : callee.object.name === 'toast' ? 'toast' : ['window', 'globalThis'].includes(callee.object.name) ? callee.property.name : ''
      if (['alert', 'confirm', 'prompt'].includes(name)) report(n, `native ${name}()`)
      // Messages shown by toasts and writes must be translated too.
      if (['toast', 'send', 'act'].includes(name) && n.arguments.some((a: Node, i: number) => (name === 'toast' ? i === 0 : name === 'act' ? i === 1 : i === 3) && literals(a).some(words))) report(n, `hardcoded ${name}() message`)
    }
  })
  return out
}

describe('UI rules', () => {
  it('looks at every component', () => {
    expect(Object.keys(files).length).toBeGreaterThan(20)
  })

  it('finds no native element and no hardcoded text', () => {
    expect(Object.entries(files).flatMap(([path, source]) => check(path, source))).toEqual([])
  })

  it('catches what it is meant to catch', () => {
    const bad = `export const X = () => <div title="x"><button>Save</button><input type="date" /><p aria-label={on ? 'Close' : t('a')}>{ok && 'Done'}</p></div>; alert('hi'); window.confirm('x')`
    const found = check('./pages/X.tsx', bad).join('\n')
    for (const part of ['title attribute', 'native <button>', 'native <input>', 'native picker', 'hardcoded text "Save"', 'hardcoded aria-label "Close"', 'hardcoded text "Done"', 'native alert()', 'native confirm()']) expect(found).toContain(part)
    expect(check('./pages/Y.tsx', `export const Y = () => <form><ul><li>{t('a')} · {n}</li></ul></form>`)).toEqual([])
  })
})
