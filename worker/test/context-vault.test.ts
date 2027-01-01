import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { harness } from './harness.ts'

// A stand-in for braind behind the read-only `notes` token.
const DIR = '40-Agents/Context'
let h: Awaited<ReturnType<typeof harness>>
let calls: { name: string; args: any }[]
let version: string, head: number, conflicts: number, down: boolean
let extra: object = {}
let files: Record<string, string>
let access: string, token: string

const map = () => ({
  version, taxonomy: [], folders: ['10-Projects', 'Work', '20-Areas/Personal'],
  notes: [['orbit', 'Orbit', 0, 'projects', 20000, 'orbit.md'], ['payroll', 'Payroll', 1, 'inbox', 20000, 'payroll.md'], ['diary', 'Diary', 2, 'inbox', 20000, 'diary.md'], ['link', 'Orbit Link', 0, 'projects', 20000, 'link.md']],
  links: [[0, 1], [0, 3], [2, 3]],
})

beforeEach(async () => {
  h = await harness({ ORBIT_VAULT_KEY: 'ab'.repeat(32) })
  await h.signIn()
  calls = []
  version = 'v1'
  head = 7
  conflicts = 0
  down = false
  files = { [`${DIR}/memory/preferences.md`]: '- Short answers. <!-- 2026-01-01 · owner -->  ^m-short\n- Dark theme.\n' }
  h.outbound.handler = (_, init) => {
    if (down) throw new TypeError('offline')
    const rpc = init?.body ? JSON.parse(String(init.body)) : {}
    const ok = (result: unknown) => Response.json({ jsonrpc: '2.0', id: rpc.id, result })
    const text = (v: unknown, isError = false) => ok({ isError, content: [{ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v) }] })
    if (rpc.method === 'tools/list') return ok({ tools: ['get_note', 'write_memory', 'search_memory', 'vault_status', 'vault_map', 'request_sync'].map((name) => ({ name, description: name, inputSchema: { type: 'object', properties: name === 'write_memory' ? { expected_sha256: { type: 'string' } } : {} } })) })
    if (rpc.method !== 'tools/call') return new Response(null, { status: 404 })
    const { name, arguments: a } = rpc.params
    calls.push({ name, args: a })
    if (name === 'vault_status') return text({ head_seq: head, total_notes: 4, inbox: 0, triage: 0, proposals: 0, conflicts, devices: [{ id: 'mac', name: 'Mac', platform: 'macos', role: 'client', state: 'behind', last_sync_seq: 3, progress_pct: 40, last_seen_at: '2026-12-24T09:00:00Z' }], ...extra })
    if (name === 'vault_map') return text(a.since === version ? { version, unchanged: true } : map())
    if (name === 'request_sync') return text({ triggered: ['mac'], offline_queued: [] })
    if (name === 'search_memory') return text({ hits: [{ slug: 'orbit', title: 'Orbit', rel_path: '10-Projects/orbit.md' }, { slug: 'payroll', title: 'Payroll', rel_path: 'Work/payroll.md' }] })
    if (name === 'write_memory') { files[`${a.namespace}/${a.filename}`] = a.content; head++; return text({ ok: true }) }
    if (a.id_or_slug.startsWith(DIR)) return files[a.id_or_slug] === undefined ? text('note not found', true) : text({ rel_path: a.id_or_slug, markdown: files[a.id_or_slug] })
    if (a.id_or_slug === 'sly') return text({ rel_path: 'Work/sly.md', markdown: 'office' })
    if (a.id_or_slug === 'key') return text({ rel_path: '10-Projects/key.md', markdown: 'sk-abcdefghijklmnopqrstuvwx' })
    return text({ rel_path: '10-Projects/orbit.md', title: 'Orbit', markdown: 'The note body.' })
  }
  expect(await h.call('POST', '/api/m/tools/connections', { name: 'Notes', url: 'https://notes.example.com/mcp', auth: 'none', token: '', expires_at: null, enabled: true })).toMatchObject({ status: 200 })
  await h.call('POST', '/api/m/tools/connections', { name: 'Orbit', url: 'orbit://self', auth: 'none', token: '', expires_at: null, enabled: true })
  access = await h.jwt({ email: undefined, common_name: 'claude.access' }, { aud: 'aud-mcp' })
  token = (await h.call('POST', '/api/m/tools/agents', { name: 'Claude Code', connections: ['orbit', 'notes'], enabled: true, expires_at: null })).data.token
  await h.call('POST', '/api/m/tools/rules', { pattern: '*/*', policy: 'allow' })
  calls = []
  extra = {}
})
afterEach(async () => { await h.close() })

const get = async (path: string) => h.call('GET', `/api/m/context/${path}`)
const post = (path: string, body: object = {}) => h.call('POST', `/api/m/context/${path}`, body)
const tick = async () => { h.advance(400); await h.app.scheduled(h.env) }
const rpc = (name: string, args: object) => h.call('POST', '/mcp/claude-code', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { Origin: '', Cookie: '', 'Cf-Access-Jwt-Assertion': access, Authorization: `Bearer ${token}`, 'MCP-Protocol-Version': '2025-11-25' })
const stored = async () => JSON.stringify((await h.db.prepare('SELECT * FROM source_state').all()).results)

describe('vault view', () => {
  it('keeps titles and links, without private folders and without note text', async () => {
    await tick()
    const { data } = await get('vault')
    expect(data).toMatchObject({ available: true, server: 'Notes', status: { head_seq: 7 } })
    expect(data.map.notes.map((n: any) => n[0])).toEqual(['orbit', 'link'])
    expect(data.map.links).toEqual([[0, 1]])
    expect((await get('note?slug=orbit')).data).toMatchObject({ markdown: 'The note body.', path: '10-Projects/orbit.md' })
    const kept = await stored()
    for (const word of ['Payroll', 'Diary', 'The note body']) expect(kept).not.toContain(word)
  })

  it('asks for the map only when it changed, and keeps the last one while the computer is away', async () => {
    await tick()
    await tick()
    expect(calls.filter((c) => c.name === 'vault_map').map((c) => c.args)).toEqual([{}, { since: 'v1' }])
    down = true
    h.advance(2000)
    await h.app.scheduled(h.env)
    await h.signIn()
    const { data } = await get('vault')
    expect(data.sources[0]).toMatchObject({ state: 'stale', error: expect.stringMatching(/./) })
    expect(data.map.notes).toHaveLength(2)
    expect((await get('note?slug=orbit')).status).toBe(502)
  })

  it('does not open a private or secret note, however it is asked for', async () => {
    await tick()
    expect((await get('note?slug=Work%2Fpayroll')).data.error).toBe('vault_note')
    expect((await get('note?slug=sly')).data.error).toBe('vault_note')
    expect((await get('note?slug=key')).data).toMatchObject({ blocked: true, markdown: '' })
    expect((await get('search?q=orbit')).data.hits).toEqual([{ slug: 'orbit', title: 'Orbit', path: '10-Projects/orbit.md' }])
  })

  it('lets the owner ask for a sync, and no agent', async () => {
    expect((await post('sync', { device: 'mac' })).data).toEqual({ ok: true, asked: 1, queued: 0 })
    calls = []
    expect((await rpc('call', { tool: 'notes/request_sync', arguments: {} })).data.result.isError).toBe(true)
    expect((await rpc('search', {})).data.result.content[0].text).not.toContain('notes/request_sync')
    expect(calls).toEqual([])
  })

  it('counts folders without naming private ones, and calls out a computer that stopped syncing', async () => {
    extra = {
      folders: [{ folder: '10-Projects', total: 5, visible: 2 }, { folder: 'Work', total: 3, visible: 0 }],
      devices: [{ id: 'mac', name: 'Mac', platform: 'macos', role: 'client', state: 'idle', last_sync_seq: 7, progress_pct: 100, last_seen_at: '2026-12-24T09:00:00Z', last_synced_at: null, last_error: 'cannot read Work/payroll.md' }],
    }
    await tick()
    const { data } = await get('vault')
    expect(data.status).toMatchObject({ folders: [{ folder: '10-Projects', total: 5, visible: 2 }], held_back: 3, devices: [{ last_error: 'hidden' }] })
    expect(await stored()).not.toMatch(/payroll/i)
    expect((await h.call('GET', '/api/attention')).data).toMatchObject([{ code: 'vault_stale', params: { count: 1, name: 'Mac' } }])
  })

  it('tells the bell about conflicts that wait in Living Brain', async () => {
    conflicts = 2
    await tick()
    expect((await h.call('GET', '/api/attention')).data).toMatchObject([{ code: 'vault_conflicts', params: { count: 2 } }])
  })
})

describe('memory', () => {
  const file = () => files[`${DIR}/memory/preferences.md`]
  beforeEach(async () => { await h.call('PUT', '/api/m/context/source', { connection: 'notes', folder: DIR }); calls = [] })

  it('reads the files again only when the vault changed, or when asked', async () => {
    const reads = () => calls.filter((c) => c.name === 'get_note').length
    await tick()
    expect(reads()).toBe(0)
    head++
    await tick()
    expect(reads()).toBe(6)
    await post('refresh')
    expect(reads()).toBe(12)
  })

  it('adds, confirms and archives a line only with a recent passkey', async () => {
    expect((await post('memories', { kind: 'preference', text: 'Ships on Fridays.' })).status).toBe(200)
    expect(file()).toContain('- Ships on Fridays. <!-- 2026-12-24 · owner -->')
    expect((await post('memories/m-short/keep', { kind: 'preference' })).status).toBe(200)
    expect(file()).toContain('- Short answers. <!-- 2026-12-24 · owner -->  ^m-short')
    expect((await post('memories/m-short/archive', { kind: 'preference' })).status).toBe(200)
    expect(file()).toMatch(/## Archive\n\n- Short answers\..*<!-- archived 2026-12-24 -->  \^m-short/)
    expect((await get('pack')).data.memory.map((m: any) => m.text)).toEqual(['Dark theme.', 'Ships on Fridays.'])
    expect((await post('memories/m-short/archive', { kind: 'preference' })).data.error).toBe('context_gone')
    h.advance(301)
    expect((await post('memories', { kind: 'preference', text: 'Too late.' })).data.error).toBe('reauth')
  })

  it('shows when each agent last read its context', async () => {
    expect((await get('list')).data.agents).toEqual([{ name: 'Claude Code', last: null }])
    await rpc('call', { tool: 'orbit/context_get', arguments: {} })
    expect((await get('list')).data.agents[0].last).toBeGreaterThan(0)
  })
})
