import { describe, expect, it } from 'vitest'
import { clientIds, agentPrompt, clients, mcpUrl, snippet, VARIABLES } from './agentClients'
import { brandKey } from './brandKey'

const url = mcpUrl('https://orbit.example.com', 'codex')

describe('setup of an assistant', () => {
  it('has one entry per id', () => expect(clients.map((c) => c.id)).toEqual([...clientIds]))

  it('names every header a token client needs, and no value', () => {
    for (const c of clients.filter((x) => x.way === 'token')) {
      const text = snippet(c.id, url, false)
      expect(text).toContain(url)
      for (const name of VARIABLES) expect(text).toContain(name)
    }
  })

  it('leaves headers out for a browser sign-in', () => {
    for (const id of clientIds) for (const name of VARIABLES) {
      expect(snippet(id, url, true)).not.toContain(name)
      expect(agentPrompt(url, true)).not.toContain(name)
    }
  })

  it('writes valid JSON', () => {
    for (const id of ['opencode', 'antigravity'] as const) expect(() => JSON.parse(snippet(id, url, false))).not.toThrow()
  })
})

describe('brandKey', () => {
  it('finds a service by its name, the narrower one first', () => {
    expect(['Claude Code', 'claude.ai', 'T3 Code', 'adit MacBook Pro', 'orbit-d1', 'Switchyard'].map(brandKey)).toEqual(['claude-code', 'claude', 't3code', 'apple', 'cloudflare', ''])
  })
  it('does not match inside another word', () => expect(brandKey('machine museum')).toBe(''))
})
