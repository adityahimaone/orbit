import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { rawGithub } from '../src/skills.ts'
import { harness } from './harness.ts'

const M = '/api/m/tools'
let h: Awaited<ReturnType<typeof harness>>
let access: string, token: string
beforeEach(async () => {
  h = await harness({ ORBIT_VAULT_KEY: 'ab'.repeat(32) })
  await h.signIn()
  access = await h.jwt({ email: undefined, common_name: 'claude.access' }, { aud: 'aud-mcp' })
  expect(await h.call('POST', `${M}/connections`, { name: 'Orbit', url: 'orbit://self', auth: 'none', token: '', expires_at: null, enabled: true })).toMatchObject({ status: 200, data: { id: 'orbit' } })
  token = (await h.call('POST', `${M}/agents`, { name: 'Claude Code', connections: ['orbit'], enabled: true, expires_at: null })).data.token
})
afterEach(async () => { await h.close() })

const rpc = (method: string, params: object = {}) => h.call('POST', '/mcp/claude-code', { jsonrpc: '2.0', id: 1, method, params }, { Origin: '', Cookie: '', 'Cf-Access-Jwt-Assertion': access, Authorization: `Bearer ${token}`, 'MCP-Protocol-Version': '2025-11-25' })
const run = async (tool: string, args = {}) => {
  const { result } = (await rpc('tools/call', { name: 'call', arguments: { tool: `orbit/${tool}`, arguments: args } })).data
  return { error: !!result.isError, text: result.content[0].text as string }
}
const allow = () => h.call('POST', `${M}/rules`, { pattern: 'orbit/*', policy: 'allow' })
const save = (name: string, over = {}) => h.call('PUT', `${M}/skills/${name}`, { description: 'How to deploy', body: 'Run the tests first.', enabled: true, ...over })

describe('Orbit as a server', () => {
  it('asks like any other server, then answers from its own data without the network', async () => {
    expect(JSON.parse((await run('overview')).text).status).toBe('needs_approval')
    await allow()
    await h.call('POST', '/api/m/renewal/add', { name: 'Domain', due: '2027-01-10', cycle: 'yearly', amount: '10' })
    const before = h.outbound.calls.length
    for (const tool of ['overview', 'apps', 'incidents', 'devices', 'cloudflare', 'github', 'renewals', 'list_skills']) {
      const r = await run(tool)
      expect(r.error, `${tool}: ${r.text}`).toBe(false)
      expect(JSON.parse(r.text).now).toBe('2026-12-24T09:00:00.000Z')
    }
    expect(JSON.parse((await run('devices')).text).sources[0]).toMatchObject({ state: 'never', last_success: null })
    expect(h.outbound.calls.length).toBe(before)
  })

  it('obeys the switch of each module', async () => {
    await allow()
    await h.db.prepare("INSERT INTO modules VALUES ('apps', 0)").run()
    expect(await run('apps')).toMatchObject({ error: true, text: expect.stringContaining('switched off') })
    expect((await run('devices')).error).toBe(false)
  })

  it('can not be moved to another address, or take a token', async () => {
    const input = { name: 'X', url: 'https://x.example.dev/mcp', auth: 'none', token: '', expires_at: null, enabled: true }
    await h.call('PUT', `${M}/connections/orbit`, input)
    expect((await h.call('GET', `${M}/list`)).data.connections[0]).toMatchObject({ name: 'X', url: 'orbit://self' })
    expect((await h.call('POST', `${M}/connections`, { ...input, url: 'orbit://self', auth: 'bearer', token: 'abc' })).status).toBe(400)
    expect((await h.call('POST', `${M}/connections`, { ...input, url: 'orbit://other' })).status).toBe(400)
  })
})

describe('skills', () => {
  it('reach agents as tools and as prompts, once reading them is allowed', async () => {
    expect((await save('deploy')).status).toBe(200)
    expect((await rpc('prompts/list')).data.result.prompts).toEqual([])
    expect((await rpc('prompts/get', { name: 'deploy' })).data.error.code).toBe(-32602)
    await allow()
    expect((await rpc('prompts/list')).data.result.prompts).toEqual([{ name: 'deploy', description: 'How to deploy' }])
    expect((await rpc('prompts/get', { name: 'deploy' })).data.result.messages[0].content.text).toBe('Run the tests first.')
    expect(await run('read_skill', { name: 'deploy' })).toEqual({ error: false, text: 'Run the tests first.' })
    await h.db.prepare("INSERT INTO skill_files VALUES ('deploy', 'references/a.md', 'More', 'x')").run()
    expect((await run('read_skill', { name: 'deploy' })).text).toMatch(/^Run the tests first\.[\s\S]*read_skill_file.*references\/a\.md$/)
    expect(await run('read_skill_file', { name: 'deploy', path: 'references/a.md' })).toEqual({ error: false, text: 'More' })
    await save('deploy', { enabled: false })
    expect((await run('read_skill_file', { name: 'deploy', path: 'references/a.md' })).error).toBe(true)
    expect((await run('read_skill', { name: 'deploy' })).error).toBe(true)
    expect(JSON.parse((await run('list_skills')).text).skills).toEqual([])
  })

  it('refuse keys, bad names and a silent overwrite, and are audited', async () => {
    expect(await save('leak', { body: `use ghp_${'a'.repeat(36)}` })).toMatchObject({ status: 400, data: { error: 'looks_like_secret' } })
    expect((await save('Bad_Name')).status).toBe(404)
    await save('deploy')
    expect(await save('deploy', { create: true })).toMatchObject({ status: 409, data: { error: 'name_taken' } })
    expect((await h.call('DELETE', `${M}/skills/deploy`)).status).toBe(200)
    expect((await h.call('GET', '/api/log?log=audit')).data.entries.map((e: any) => e.action)).toEqual(expect.arrayContaining(['tools.skill_saved', 'tools.skill_removed']))
  })

  it('import from public GitHub files only, without saving', async () => {
    h.outbound.handler = (url) => new Response(url === 'https://raw.githubusercontent.com/a/b/main/s/SKILL.md' ? '---\nname: review\ndescription: "Look at \\"it\\""\nallowed-tools: Bash\n---\nBody' : '', { status: url.includes('raw.') ? 200 : 404 })
    expect((await h.call('POST', `${M}/skills/fetch`, { url: 'https://github.com/a/b/blob/main/s/SKILL.md' })).data).toEqual({ name: 'review', description: 'Look at "it"', body: 'Body', source: 'https://raw.githubusercontent.com/a/b/main/s/SKILL.md' })
    expect((await h.call('GET', `${M}/skills`)).data.skills).toEqual([])
    for (const u of ['https://evil.dev/a', 'http://raw.githubusercontent.com/a/b/c', 'https://github.com/a/b', 'x']) expect(rawGithub(u), u).toBe(null)
  })
})
