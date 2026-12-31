import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { harness } from './harness.ts'

// A stand-in for braind: get_note and write_memory over a folder of files.
const DIR = '40-Agents/Context'
const hex = (v: string) => createHash('sha256').update(v).digest('hex')
let h: Awaited<ReturnType<typeof harness>>
let files: Record<string, string>
let calls: { name: string; args: any }[]
let down: boolean
/** An older braind has no expected_sha256. */
let guarded: boolean
/** The owner edits the file between Orbit's read and its write. */
let racing: boolean
let access: string, token: string

const user = '---\nid: 0199\n---\n# About me\n\n- Name: Adit\n'
const preferences = '# Preferences\n\n- Short answers. <!-- 2026-12-01 · owner -->  ^m-short\n- Dark theme.\n\n## Archive\n\n- Long answers.\n'
const projects = '## orbit\n\n- Uses D1. ^m-d1\n\n## notes\n\n- Rust daemon. #pin\n'

beforeEach(async () => {
  h = await harness({ ORBIT_VAULT_KEY: 'ab'.repeat(32) })
  await h.signIn()
  files = { [`${DIR}/USER.md`]: user, [`${DIR}/memory/preferences.md`]: preferences, [`${DIR}/memory/projects.md`]: projects }
  calls = []
  down = false
  guarded = true
  racing = false
  h.outbound.handler = (_, init) => {
    if (down) throw new TypeError('offline')
    const rpc = init?.body ? JSON.parse(String(init.body)) : {}
    const ok = (result: unknown) => Response.json({ jsonrpc: '2.0', id: rpc.id, result })
    const text = (v: unknown, isError = false) => ok({ isError, content: [{ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v) }] })
    if (rpc.method === 'tools/list') return ok({ tools: ['get_note', 'write_memory', 'propose_edit', 'search_memory'].map((name) => ({ name, description: name, inputSchema: { type: 'object', properties: name === 'write_memory' && guarded ? { expected_sha256: { type: 'string' } } : {} } })) })
    if (rpc.method !== 'tools/call') return new Response(null, { status: 404 })
    const { name, arguments: a } = rpc.params
    calls.push({ name, args: a })
    if (name === 'get_note') {
      const md = files[a.id_or_slug]
      return md === undefined ? text(`note not found or outside read ACL: ${a.id_or_slug}`, true) : text({ rel_path: a.id_or_slug, markdown: md })
    }
    if (name === 'write_memory') {
      const path = `${a.namespace}/${a.filename}`
      if (racing) files[path] = `${files[path]}- Typed just now.\n`
      if (a.expected_sha256 !== (files[path] === undefined ? '' : hex(files[path]))) return text(`sha256 mismatch: \`${path}\` changed since it was read`, true)
      files[path] = a.content
      return text({ ok: true })
    }
    return text({ hits: [] })
  }
  const add = (body: object) => h.call('POST', '/api/m/tools/connections', { auth: 'none', token: '', expires_at: null, enabled: true, ...body })
  expect(await add({ name: 'Context', url: 'https://notes.example.com/mcp' })).toMatchObject({ status: 200, data: { id: 'context' } })
  expect(await add({ name: 'Orbit', url: 'orbit://self' })).toMatchObject({ status: 200 })
  access = await h.jwt({ email: undefined, common_name: 'claude.access' }, { aud: 'aud-mcp' })
  token = (await h.call('POST', '/api/m/tools/agents', { name: 'Claude Code', connections: ['orbit', 'context'], enabled: true, expires_at: null })).data.token
  await h.call('POST', '/api/m/tools/rules', { pattern: '*/*', policy: 'allow' })
})
afterEach(async () => { await h.close() })

const choose = (folder = DIR) => h.call('PUT', '/api/m/context/source', { connection: 'context', folder })
const rpc = (name: string, args: object) => h.call('POST', '/mcp/claude-code', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { Origin: '', Cookie: '', 'Cf-Access-Jwt-Assertion': access, Authorization: `Bearer ${token}`, 'MCP-Protocol-Version': '2025-11-25' })
const tool = async (name: string, args: object = {}) => {
  const { result } = (await rpc('call', { tool: `orbit/${name}`, arguments: args })).data
  const text = result.content[0].text as string
  return { error: !!result.isError, text, data: text.startsWith('{') ? JSON.parse(text) : null }
}
const list = async () => (await h.call('GET', '/api/m/context/list')).data
const propose = (over: object = {}) => tool('memory_propose', { text: 'Ships on Fridays.', kind: 'preference', reason: 'Said twice.', ...over })
const act = (id: string, what: string, body?: object) => h.call('POST', `/api/m/context/proposals/${id}/${what}`, body)
const writes = () => calls.filter((c) => c.name === 'write_memory')
const audit = async () => (await h.db.prepare("SELECT action FROM audit WHERE action LIKE 'context.%' ORDER BY seq").all<{ action: string }>()).results.map((r) => r.action)

describe('reading', () => {
  it('copies only the chosen folder, and gives agents the pack without archive or frontmatter', async () => {
    expect((await tool('context_get')).text).toContain('context_not_set_up')
    expect((await choose()).status).toBe(200)
    expect(calls.map((c) => c.args.id_or_slug).every((p) => p.startsWith(`${DIR}/`))).toBe(true)
    const { data } = await tool('context_get', { project: 'orbit' })
    expect(data.profile).toBe('# About me\n\n- Name: Adit')
    expect(data.memory.map((m: any) => m.text)).toEqual(['Short answers.', 'Dark theme.', 'Uses D1.', 'Rust daemon. #pin'])
    expect(data).toMatchObject({ source: { state: 'live' }, projects: ['orbit', 'notes'] })
    expect((await tool('memory_search', { query: 'rust' })).data.memories).toMatchObject([{ text: 'Rust daemon. #pin', project: 'notes' }])
  })

  it('keeps the old copy with its age while the computer is away, without asking it', async () => {
    await choose()
    down = true
    h.advance(2000)
    // One tick runs four sources at most, those that never ran first, so this one gets the second.
    await h.app.scheduled(h.env)
    await h.app.scheduled(h.env)
    const before = calls.length
    const { data } = await tool('context_get')
    expect(data.source).toMatchObject({ state: 'stale', last_sync: '2026-12-24T09:00:00.000Z', error: expect.stringMatching(/./) })
    expect(data.memory.length).toBe(3)
    expect(calls.length).toBe(before)
  })

  it('does not copy a file that holds a key', async () => {
    files[`${DIR}/memory/facts.md`] = '- The key is sk-abcdefghijklmnopqrstuvwx\n'
    await choose()
    expect((await list()).files.find((f: any) => f.name === 'memory/facts.md')).toMatchObject({ blocked: 'secret', body: '' })
    expect((await tool('context_get')).text).not.toContain('sk-abc')
    expect(JSON.stringify((await h.db.prepare('SELECT * FROM source_state').all()).results)).not.toContain('sk-abc')
  })

  it('refuses private folders and needs a recent passkey to choose one', async () => {
    for (const folder of ['Work/Context', 'Keys', 'a/../b', 'Personal', 'fast-8']) expect((await choose(folder)).data.error, folder).toBe('context_folder')
    h.advance(301)
    expect((await choose()).data.error).toBe('reauth')
    expect(calls).toEqual([])
  })

  it('forgets the copy with the server or the switch', async () => {
    await choose()
    await h.db.prepare("INSERT INTO modules VALUES ('context', 0)").run()
    expect((await tool('context_get')).text).toContain('switched off')
    await h.db.prepare("DELETE FROM modules WHERE id = 'context'").run()
    expect((await h.call('DELETE', '/api/m/tools/connections/context')).status).toBe(200)
    expect((await tool('context_get')).text).toContain('context_not_set_up')
    expect((await h.db.prepare("SELECT * FROM source_state WHERE source = 'context'").all()).results).toEqual([])
  })
})

describe('permission', () => {
  beforeEach(async () => { await choose(); calls = [] })

  it('never lets an agent write through the context connection, whatever the rules say', async () => {
    for (const name of ['write_memory', 'propose_edit']) {
      const { result } = (await rpc('call', { tool: `context/${name}`, arguments: { namespace: DIR, filename: 'USER.md', content: 'x' } })).data
      expect(result.isError, name).toBe(true)
    }
    expect((await rpc('search', {})).data.result.content[0].text).not.toMatch(/context\/(write_memory|propose_edit)/)
    expect(calls).toEqual([])
  })

  it('writes nothing until the owner approves with a passkey', async () => {
    const id = (await propose()).data.proposal
    expect(writes()).toEqual([])
    expect((await list()).proposals).toMatchObject([{ id, state: 'open', agent: 'claude-code' }])
    expect((await h.call('GET', '/api/attention')).data).toMatchObject([{ code: 'context_waiting', params: { count: 1 } }])
    h.advance(301)
    expect((await act(id, 'approve', {})).data.error).toBe('reauth')
    expect(writes()).toEqual([])
    expect((await act(id, 'reject')).status).toBe(200)
    expect(await audit()).toEqual(['context.source', 'context.reject'])
  })

  it('refuses secrets, office work, and text that could leave its line', async () => {
    for (const [over, code] of [
      [{ text: 'token sk-abcdefghijklmnopqrstuvwx' }, 'context_secret'], [{ text: 'Fast 8 sprint ends Monday' }, 'context_office'],
      [{ text: 'one\n## Archive' }, 'context_text'], [{ text: 'hide <!-- this' }, 'context_text'], [{ text: 'steals ^m-short' }, 'context_text'],
      [{ kind: 'persona' }, 'context_kind'], [{ kind: 'project', project: 'Archive' }, 'context_project'], [{ replaces: 'm-nope' }, 'context_gone'],
    ] as const) expect((await propose(over)).text, code).toContain(code)
    expect((await list()).proposals).toEqual([])
  })

  it('keeps one copy of a repeated suggestion, and limits how many wait', async () => {
    const id = (await propose()).data.proposal
    expect((await propose()).data.proposal).toBe(id)
    for (let i = 0; i < 19; i++) await propose({ text: `Fact number ${i}` })
    expect((await propose({ text: 'One more' })).text).toContain('context_too_many')
  })
})

describe('writing', () => {
  beforeEach(async () => { await choose(); calls = [] })
  const file = () => files[`${DIR}/memory/preferences.md`]

  it('adds the line before the archive, keeping what the owner wrote', async () => {
    const id = (await propose()).data.proposal
    expect((await act(id, 'approve', {})).data).toEqual({ ok: true, written: true })
    expect(file()).toMatch(/- Dark theme\.\n- Ships on Fridays\. <!-- 2026-12-24 · claude-code -->  \^m-[0-9a-f]{8}\n\n## Archive\n\n- Long answers\.\n$/)
    expect(writes()[0].args).toMatchObject({ namespace: `${DIR}/memory`, filename: 'preferences.md', expected_sha256: hex(preferences) })
    expect(await audit()).toEqual(['context.source', 'context.approve', 'context.write'])
    // The copy agents read follows at once.
    expect((await tool('memory_search', { query: 'fridays' })).data.memories).toHaveLength(1)
    expect((await act(id, 'approve', {})).data.error).toBe('context_answered')
  })

  it('moves what is replaced to the archive and takes the owner’s words', async () => {
    const id = (await propose({ text: 'Long answers for designs.', replaces: 'm-short' })).data.proposal
    await act(id, 'approve', { text: 'Long answers for design reviews.' })
    expect(file()).toContain('- Long answers for design reviews. <!--')
    expect(file()).toMatch(/## Archive\n\n- Long answers\.\n- Short answers\. <!-- 2026-12-01 · owner --> <!-- replaced 2026-12-24 by \^m-[0-9a-f]{8} -->  \^m-short\n$/)
    expect((await tool('context_get')).data.memory.map((m: any) => m.text)).not.toContain('Short answers.')
  })

  it('creates a missing file and a new project part', async () => {
    const a = (await propose({ kind: 'decision', text: 'No office data.' })).data.proposal
    await act(a, 'approve', {})
    expect(writes()[0].args.expected_sha256).toBe('')
    expect(files[`${DIR}/memory/decisions.md`]).toContain('- No office data.')
    const b = (await propose({ kind: 'project', project: 'glaze', text: 'Vault stays local.' })).data.proposal
    await act(b, 'approve', {})
    expect(files[`${DIR}/memory/projects.md`]).toMatch(/## glaze\n\n- Vault stays local\./)
  })

  it('does not overwrite an edit made at the same moment', async () => {
    const id = (await propose()).data.proposal
    racing = true
    expect((await act(id, 'approve', {})).data).toEqual({ ok: true, written: false, waiting: 'context_changed' })
    expect(file()).toContain('- Typed just now.')
    expect(file()).not.toContain('Fridays')
    racing = false
    expect((await act(id, 'write')).status).toBe(200)
    expect(file()).toContain('- Typed just now.')
    expect(file()).toContain('Fridays')
  })

  it('stays off while the server can not refuse a stale write, and offers it later', async () => {
    guarded = false
    await h.call('POST', '/api/m/tools/connections/context/sync')
    expect((await list()).write).toBe('unsupported')
    const id = (await propose()).data.proposal
    expect((await act(id, 'approve', {})).data).toMatchObject({ written: false, waiting: 'context_write_off' })
    expect((await act(id, 'write')).data.error).toBe('context_write_off')
    expect(writes()).toEqual([])
    expect((await list()).proposals).toMatchObject([{ state: 'approved', line: expect.stringContaining('- Ships on Fridays. <!--') }])
  })

  it('keeps the approval while the computer is away', async () => {
    const id = (await propose()).data.proposal
    down = true
    expect((await act(id, 'approve', {})).data).toMatchObject({ ok: true, written: false })
    expect((await list()).proposals[0].state).toBe('approved')
    down = false
    expect((await act(id, 'write')).status).toBe(200)
  })
})
