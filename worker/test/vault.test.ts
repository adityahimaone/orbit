import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { harness, sha } from './harness.ts'

let h: Awaited<ReturnType<typeof harness>>
beforeEach(async () => { h = await harness(); await h.signIn() })
afterEach(async () => { await h.close() })

const TOKEN = 'v'.repeat(43)
const addToken = (scopes: string) => h.db.prepare('INSERT INTO agent_tokens (id, label, token_hash, created_at, scopes) VALUES (?,?,?,0,?)').bind('v1', 'mac', sha(TOKEN), scopes).run()
const good = { total: 120, reused: 8, weak: 5, old: 40, no_totp: 90, plain_http: 2, leaked: null as number | null }
const push = (over: object = {}, path = 'vault', extra: object = {}) => h.call('POST', `/api/agent/${path}`, { vault: { collected_at: new Date(h.clock.now).toISOString(), ...good, ...over }, ...extra }, { 'Cf-Access-Jwt-Assertion': h.agentJWT, Authorization: `Bearer ${TOKEN}`, Origin: '', Cookie: '' })
const list = async () => (await h.call('GET', '/api/m/vault/list')).data
const open = async () => (await h.call('GET', '/api/attention')).data.map((i: any) => [i.key, i.params])
const link = 'https://vault.bitwarden.com/#/vault?itemId=1f0c4a52-7a0e-4d0b-9a53-b05a0123abcd'

describe('Bitwarden counts', () => {
  it('keeps numbers over time and refuses everything else', async () => {
    await addToken('vault')
    for (const bad of [{ names: ['Bank'] }, { total: '120' }, { weak: -1 }, { weak: 121 }, { weak: 1.5 }, { old: null }, { error: 'Bank' }, { leaked: 'Bank' }, { reused: undefined }]) expect((await push(bad)).status).toBe(400)
    expect((await push({}, 'vault', { note: 'Bank' })).status).toBe(400)
    expect(await list()).toMatchObject({ checks: [], sources: [], leaks: null })
    expect((await push()).status).toBe(200)
    h.advance(3600)
    expect((await push({ weak: 3, leaked: 1 })).status).toBe(200)
    await h.signIn()
    const v = await list()
    expect(v.checks.map((c: any) => [c.weak, c.leaked])).toEqual([[5, null], [3, 1]])
    expect(v.sources[0]).toMatchObject({ source: 'bitwarden', state: 'live' })
    expect(await open()).toEqual([['vault:leaked', { count: 1 }]])
  })

  it('lets its token do nothing else, and other tokens not this', async () => {
    await addToken('vault')
    expect((await push({}, 'devices')).status).toBe(403)
    await h.db.prepare("UPDATE agent_tokens SET scopes = 'devices,services'").run()
    expect((await push()).status).toBe(403)
  })

  it('gives the skills that are on to a computer with that scope only', async () => {
    await addToken('vault')
    const get = () => h.call('GET', '/api/agent/skills', undefined, { 'Cf-Access-Jwt-Assertion': h.agentJWT, Authorization: `Bearer ${TOKEN}`, Origin: '', Cookie: '' })
    for (const [name, enabled] of [['deploy', true], ['draft', false]] as const) await h.call('PUT', `/api/m/tools/skills/${name}`, { description: 'd', body: 'b', enabled })
    expect((await get()).status).toBe(403)
    await h.db.prepare("UPDATE agent_tokens SET scopes = 'vault,skills'").run()
    expect((await get()).data).toEqual({ skills: [{ name: 'deploy', description: 'd', body: 'b' }] })
    await h.call('PUT', '/api/modules/tools', { enabled: false })
    expect((await get()).status).toBe(403)
  })

  it('says when the last check is too old', async () => {
    await addToken('vault')
    await push()
    h.advance(31 * 86400)
    await h.app.scheduled(h.env)
    const rows = (await h.db.prepare("SELECT key, params FROM attention WHERE module = 'vault' AND resolved_at IS NULL").all()).results
    expect(rows).toEqual([{ key: 'vault:leakcheck', params: '{}' }, { key: 'vault:old', params: '{"count":31}' }])
  })
})

const ID = '1f0c4a52-7a0e-4d0b-9a53-b05a0123abcd'
const put = (path: string, b: unknown) => h.call('PUT', `/api/m/vault/${path}`, b)
const post = (path: string, b?: unknown) => h.call('POST', `/api/m/vault/${path}`, b)

describe('care for the vault', () => {
  it('remembers the last look for leaks and asks for a new one after 30 days', async () => {
    await addToken('vault')
    await push()
    expect(await open()).toEqual([['vault:leakcheck', {}]])
    expect((await h.call('GET', '/api/attention')).data[0]).toMatchObject({ code: 'vault_leaks_never', detail: 'orbit-link vault --leaks' })
    h.advance(60)
    await push({ leaked: 2, reused: 6 })
    h.advance(31 * 86400)
    // A newer check without --leaks must not hide what the older one found.
    await push({ reused: 3 })
    await h.signIn()
    expect(await open()).toEqual([['vault:leaked', { count: 2 }], ['vault:leakcheck', { count: 31 }]])
    const v = await list()
    expect(v.leaks).toMatchObject({ value: 2 })
    expect(v.first).toMatchObject({ reused: 8, weak: 5, leaked: 2 })
  })

  it('keeps goals and ticked steps, with the number at the time', async () => {
    await addToken('vault')
    await push()
    expect((await put('targets/reused', { value: 2 })).status).toBe(200)
    expect((await put('targets/total', { value: 2 })).status).toBe(404)
    for (const value of [-1, 1.5, '2', 100_001]) expect((await put('targets/weak', { value })).status).toBe(400)
    expect((await put('steps/reused', { done: true })).status).toBe(200)
    expect((await put('steps/leaked', { done: true })).status).toBe(200)
    expect((await put('steps/old', { done: true })).status).toBe(404)
    let v = await list()
    expect(v.targets).toEqual({ reused: 2 })
    expect(v.steps).toMatchObject({ reused: { count_then: 8 }, leaked: { count_then: null } })
    await put('steps/reused', { done: false })
    v = await list()
    expect(Object.keys(v.steps)).toEqual(['leaked'])
  })

  it('reminds about one item from its ID and the owner\'s own words only', async () => {
    const good = { item: ID, label: 'bank card', due: '2027-01-01', every: 6 }
    for (const [over, error] of [[{ item: 'mybank.com' }, 'not_vault_link'], [{ label: 'me@mail.dev' }, 'label_not_private'], [{ label: 'https://bank.dev' }, 'label_not_private'], [{ label: '' }, 'invalid_input'], [{ due: '2027-02-30' }, 'invalid_input'], [{ every: 1 }, 'invalid_input'], [{ password: 'x' }, 'invalid_input']] as const) {
      expect((await post('rotations', { ...good, ...over })).data.error).toBe(error)
    }
    expect((await post('rotations', { ...good, item: `${link}&search=bank` })).status).toBe(200)
    expect((await post('rotations', good)).data.error).toBe('item_known')
    const [r] = (await list()).rotations
    expect(r).toMatchObject({ url: link, label: 'bank card', due: '2027-01-01', every: 6, days: 8 })
    expect(await open()).toEqual([])
    h.advance(86400)
    await h.app.scheduled(h.env)
    await h.signIn()
    expect(await open()).toEqual([[`vault:rotate:${r.id}:2027-01-01`, { name: 'bank card', count: 7 }]])
    expect((await post(`rotations/${r.id}/done`)).status).toBe(200)
    expect((await list()).rotations[0].due).toBe('2027-06-25')
    expect(await open()).toEqual([])
    expect((await h.call('PUT', `/api/m/vault/rotations/${r.id}`, { ...good, every: 0 })).status).toBe(200)
    await post(`rotations/${r.id}/done`)
    expect((await list()).rotations).toEqual([])
    expect((await h.call('DELETE', `/api/m/vault/rotations/${r.id}`)).status).toBe(404)
  })

  it('gives the extension token the numbers and nothing else', async () => {
    const get = (over: Record<string, string> = {}) => h.call('GET', '/api/agent/vault', undefined, { 'Cf-Access-Jwt-Assertion': h.agentJWT, Authorization: `Bearer ${TOKEN}`, Origin: '', Cookie: '', ...over })
    await addToken('vault')
    await push({ leaked: 1 })
    // The token that sends cannot read, and the one that reads cannot send.
    expect((await get()).status).toBe(403)
    await h.db.prepare("UPDATE agent_tokens SET scopes = 'vault-read'").run()
    expect((await push()).status).toBe(403)
    await post('rotations', { item: ID, label: 'bank card', due: '2027-01-01', every: 6 })
    const res = await get()
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(res.data).toEqual({ checked_at: expect.any(Number), stale: false, leaks_checked_at: expect.any(Number), counts: { total: 120, reused: 8, weak: 5, old: 40, plain_http: 2, no_totp: 90, leaked: 1 } })
    expect((await get({ Authorization: 'Bearer ' + 'x'.repeat(43) })).status).toBe(401)
    expect((await get({ 'Cf-Access-Jwt-Assertion': '' })).status).toBe(403)
    await h.signIn()
    await h.call('PUT', '/api/modules/vault', { enabled: false })
    expect((await get()).status).toBe(403)
  })
})

describe('links to Bitwarden', () => {
  it('stores only the address of an item', async () => {
    const item = { name: 'Domain', due: '2027-12-26', cycle: 'yearly', amount: '' }
    expect((await h.call('POST', '/api/m/renewal/items', { ...item, vault_url: 'https://evil.dev/' })).data.error).toBe('not_vault_link')
    expect((await h.call('POST', '/api/m/renewal/items', { ...item, vault_url: `${link}&search=bank` })).status).toBe(200)
    expect((await h.call('GET', '/api/m/renewal/list')).data.items.find((i: any) => i.name === 'Domain').vault_url).toBe(link)
    await h.db.prepare("INSERT INTO connections (id, name, url, auth, created_at) VALUES ('n', 'N', 'https://n.example.dev/mcp', 'none', 1)").run()
    expect((await h.call('PUT', '/api/m/tools/connections/n/vault', { url: 'javascript:alert(1)' })).status).toBe(400)
    expect((await h.call('PUT', '/api/m/tools/connections/n/vault', { url: link })).status).toBe(200)
    expect((await h.call('GET', '/api/m/tools/list')).data.connections[0].vault_url).toBe(link)
    expect((await h.call('PUT', '/api/m/tools/connections/gone/vault', { url: '' })).status).toBe(404)
  })
})
