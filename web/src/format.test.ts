import { beforeEach, describe, expect, it } from 'vitest'
import { actionName, age, attentionDetail, attentionTitle, pct, share, sourceError, status, visible, type Node } from './format'
import { pageWords, setLang } from './i18n'

const node: Node = { name: 'a', os: 'linux', online: true, load_avg: null, mem_pct: null, disk_pct: null, lat: null, lon: null, self: false }

beforeEach(() => setLang('en'))

describe('format', () => {
  it('keeps unknown distinct from zero', () => {
    expect(pct(null)).toBe('—')
    expect(pct(0)).toBe('0%')
    expect(status({ ...node, online: null })).toBe('unknown')
    expect(status({ ...node, online: false })).toBe('off')
    expect(status({ ...node, disk_pct: 93 })).toBe('danger')
  })

  it('makes hidden characters visible', () => {
    expect(visible('a\u202eb\u200bc\n\u{e0041}é✓')).toBe('a\\u{202e}b\\u{200b}c\n\\u{e0041}é✓')
  })

  it('writes relative ages in the chosen language', async () => {
    expect(age(0, 1000)).toBe('never')
    expect(age(100, 101_000)).toBe('just now')
    expect(age(100, 220_000)).toBe('2 min ago')
    await setLang('id')
    expect(age(0, 1000)).toBe('belum pernah')
    expect(age(100, 220_000)).toContain('lalu')
  })
})

describe('i18n', () => {
  it('defaults to English and switches to Indonesian', async () => {
    await pageWords()
    expect(attentionTitle('node_down', { name: 'sg' })).toBe('sg is offline')
    expect(actionName('passkey.register')).toBe('Passkey registered')
    await setLang('id')
    expect(attentionTitle('node_down', { name: 'sg' })).toBe('sg mati')
    expect(actionName('passkey.register')).toBe('Passkey didaftarkan')
  })

  it('handles plurals, variants and codes it does not know', () => {
    expect(attentionTitle('alerts', { count: 1, repo: 'x' })).toBe('1 high finding in x')
    expect(attentionTitle('alerts', { count: 3, repo: 'x' })).toBe('3 high findings in x')
    expect(attentionTitle('host_down', { name: 'h', status: 0 })).toBe('h is not answering')
    expect(attentionTitle('host_down', { name: 'h', status: 502 })).toBe('h answers HTTP 502')
    expect(attentionTitle('cert_expiry', { name: 'h', count: -2 })).toBe('Certificate of h has expired')
    expect(attentionTitle('Domain jatuh tempo', {})).toBe('Domain jatuh tempo')
    expect(attentionDetail({ code: 'source_failed', params: {}, detail: 'HTTP 500' })).toBe('HTTP 500')
  })
})

it('never shows a small share as nothing', () => {
  expect([share(0), share(0.03), share(1), share(99.9)]).toEqual(['0%', '<1%', '1%', '99%'])
})

it('turns a source failure into a sentence, never the raw exception', () => {
  expect(sourceError("TypeError: Cannot read properties of undefined (reading 'x')")).toBe('Orbit could not read the answer, details are in the Log')
  expect(sourceError('status 403')).toBe('the service refused Orbit’s key or token')
  expect(sourceError('status 502')).toBe('the service answered with status 502')
  expect(sourceError('unreachable')).toBe('the service did not answer')
  expect(sourceError('cut_off turso')).toBe('calls are paused after repeated failures, see Settings, Sources')
})
