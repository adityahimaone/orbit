import { describe, expect, it } from 'vitest'
import { connectionStatus, installed } from './mcp'
import type { Connection } from './types'

const c = (over: Partial<Connection>): Connection => ({ id: 'a', name: 'A', url: 'https://a.example/mcp', machine: null, auth: 'oauth', place: '', kind: '', vault_url: '', outside: true, app: '', created_at: 1, has_secret: true, expires_at: null, enabled: true, protocol: '', server: '', checked_at: 1, ok_at: 1, error: '', ...over })

describe('apps', () => {
  it('put accounts of one app together and keep own servers apart', () => {
    const connections = [c({ id: 'gmail-work', name: 'Gmail work', app: 'gmail' }), c({ id: 'notes', name: 'Notes' }), c({ id: 'gmail', name: 'Gmail', app: 'gmail' })]
    const catalogue = [{ id: 'gmail', name: 'Gmail', url: '', access: 'client' as const }]
    expect(installed({ connections, catalogue }).map((a) => [a.name, a.accounts.length])).toEqual([['Gmail', 2], ['Notes', 1]])
  })

  it('never call an account connected that is signed out, off or failing', () => {
    const mark = (over: Partial<Connection>) => connectionStatus(c(over), []).s
    expect(mark({})).toBe('ok')
    expect(mark({ has_secret: false })).toBe('warn')
    expect(mark({ error: 'sign_in_again' })).toBe('warn')
    expect(mark({ error: 'no_answer' })).toBe('danger')
    expect(mark({ enabled: false })).toBe('off')
  })
})
