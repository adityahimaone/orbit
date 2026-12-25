import { describe, expect, it } from 'vitest'
import { apply, entries, search, starters } from './context'

const change = { kind: 'fact' as const, text: 'New.', project: '', replaces: '', id: 'm-new', date: '2026-12-24', agent: 'codex' }

describe('context files', () => {
  it('reads lines with and without ids, and nothing from frontmatter or the archive', () => {
    const got = entries('---\ntags:\n- hidden\n---\n- One <!-- a --> ^m-1\r\n  - nested detail\n* Two\n\n## Archived\n\n- Old\n\n# Next\n\n- Three\n', 'fact')
    expect(got.map((e) => [e.text, e.meta])).toEqual([['One', 'a'], ['Two', ''], ['Three', '']])
    expect(got[0].id).toBe('m-1')
    expect(got[1].id).toMatch(/^h-/)
  })

  it('replaces a line that has no id, found by its hash', () => {
    const body = '- Old fact\n'
    const next = apply(body, { ...change, replaces: entries(body, 'fact')[0].id })!
    expect(next).toBe('- New. <!-- 2026-12-24 · codex -->  ^m-new\n\n## Archive\n\n- Old fact <!-- replaced 2026-12-24 by ^m-new -->\n')
    expect(apply(body, { ...change, replaces: 'h-00000000' })).toBeNull()
  })

  it('keeps frontmatter and starts an empty file cleanly', () => {
    expect(apply('---\nid: x\n---\n# Facts\n', change)).toBe('---\nid: x\n---\n# Facts\n- New. <!-- 2026-12-24 · codex -->  ^m-new\n')
    expect(apply('', change)).toBe('- New. <!-- 2026-12-24 · codex -->  ^m-new\n')
  })

  it('ranks by the words that match', () => {
    const all = entries('- uses D1\n- D1 backup to Turso\n- dark theme\n', 'fact')
    expect(search(all, 'turso backup d1').map((e) => e.text)).toEqual(['D1 backup to Turso', 'uses D1'])
    expect(search(entries(starters['USER.md'], 'profile'), '').length).toBeGreaterThan(0)
  })
})
