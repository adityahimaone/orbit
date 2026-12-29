import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { harness, sha } from './harness.ts'

let h: Awaited<ReturnType<typeof harness>>
let key: Awaited<ReturnType<typeof h.signIn>>
beforeEach(async () => { h = await harness(); key = await h.signIn() })
afterEach(async () => { await h.close() })

const TOKEN = 'o'.repeat(43)
const addToken = (scopes = 'office') => h.db.prepare('INSERT INTO agent_tokens (id, label, token_hash, created_at, scopes) VALUES (?,?,?,0,?)').bind(scopes, 'office', sha(TOKEN), scopes).run()
const push = (body: unknown, token = TOKEN) => h.call('POST', '/api/agent/office', body, { 'Cf-Access-Jwt-Assertion': h.agentJWT, Authorization: `Bearer ${token}`, Origin: '', Cookie: '' })
const hello = (steps: object = {}, company = 'acme', token = TOKEN) => h.call('POST', '/api/agent/office/hello', { company, steps }, { 'Cf-Access-Jwt-Assertion': h.agentJWT, Authorization: `Bearer ${token}`, Origin: '', Cookie: '' })
const report = (over: object = {}, at = h.clock.now) => ({ company: 'acme', plugin: 'gitlab', collected_at: new Date(at).toISOString(), items: [{ section: 'mr', ref: '!4', title: 'Sample', url: 'javascript:alert(1)', secret: 'x' }], ...over })

async function company(plugin = 'gitlab') {
  const id = (await h.call('POST', '/api/m/office/companies', { name: 'Acme' })).data.id as number
  if (plugin) await h.call('PUT', `/api/m/office/companies/${id}/plugins/${plugin}`, { link: 'https://git.example.com' })
  return id
}
const detail = async (id: number) => (await h.call('GET', `/api/m/office/companies/${id}`)).data
const count = async (table: string) => (await h.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())!.n

describe('office', () => {
  it('takes a report only from a token with the office scope', async () => {
    await company()
    await addToken('devices,services')
    expect((await push(report())).status).toBe(403)
    await h.db.prepare("UPDATE agent_tokens SET scopes = 'office'").run()
    expect((await push(report())).status).toBe(200)
  })

  it('takes nothing for a plugin the owner did not add, and nothing while the module is off', async () => {
    await addToken()
    await company('')
    expect((await push(report())).status).toBe(404)
    await h.call('PUT', '/api/m/office/companies/1/plugins/gitlab', { link: '' })
    await h.call('PUT', '/api/modules/office', { enabled: false })
    expect((await push(report())).status).toBe(403)
    expect(await count('office_data')).toBe(0)
  })

  it('keeps known fields only and never a script link', async () => {
    await addToken()
    const id = await company()
    await push(report({ more: true }))
    expect((await detail(id)).company.plugins[0].more).toBe(true)
    expect((await detail(id)).items.gitlab).toEqual([{ section: 'mr', ref: '!4' }])
    expect((await push(report({ items: [{ section: 'story', ref: '#1' }] }, h.clock.now + 1000))).status).toBe(400)
    expect((await push(report({ items: 'all' }))).status).toBe(400)
  })

  it('ignores an older report, marks old data stale and keeps it when a read fails', async () => {
    await addToken()
    const id = await company()
    await push(report())
    await push(report({ items: [] }, h.clock.now - 60_000))
    let v = await detail(id)
    expect(v.company.plugins[0]).toMatchObject({ state: 'live', counts: { mr: 1 } })
    h.advance(3 * 3600)
    await h.signIn()
    await push({ company: 'acme', plugin: 'gitlab', error: 'http://inside.example refused' })
    v = await detail(id)
    expect(v.company.plugins[0]).toMatchObject({ state: 'stale', error: 'bad_answer' })
    expect(v.items.gitlab).toHaveLength(1)
  })

  it('deletes everything a company sent with it', async () => {
    await addToken()
    const id = await company()
    await push(report())
    expect((await h.call('DELETE', `/api/m/office/companies/${id}`)).status).toBe(200)
    for (const table of ['office_companies', 'office_plugins', 'office_data', 'office_texts', 'office_codes']) expect(await count(table)).toBe(0)
    expect((await push(report())).status).toBe(404)
  })

  describe('titles and descriptions', () => {
    const words = { items: [{ section: 'mr', ref: '!4', project: 'g/p', title: 'Sample', text: 'First line\n\nsecond line' }], content: true }
    const plugin = async (id: number) => (await detail(id)).company.plugins[0]
    const text = (id: number) => h.call('GET', `/api/m/office/companies/${id}/plugins/gitlab/text?key=${encodeURIComponent(JSON.stringify(['mr', 'g/p', '!4']))}`)
    const allow = (id: number, on: boolean) => h.call(on ? 'PUT' : 'DELETE', `/api/m/office/companies/${id}/plugins/gitlab/content`, on ? {} : undefined)

    it('withholds them by default, even when the connector sends them', async () => {
      await addToken()
      const id = await company()
      await push(report(words))
      expect(await plugin(id)).toMatchObject({ content: 'off', content_at: 0 })
      expect((await detail(id)).items.gitlab).toEqual([{ section: 'mr', ref: '!4', project: 'g/p' }])
      expect((await text(id)).status).toBe(404)
      expect(JSON.stringify((await h.db.prepare('SELECT * FROM office_data').all()).results)).not.toContain('Sample')
    })

    it('keeps and shows them once allowed, and says that older items wait for the next read', async () => {
      await addToken()
      const id = await company()
      await hello()
      await push(report())
      expect((await allow(id, true)).status).toBe(200)
      expect(await plugin(id)).toMatchObject({ content: 'pending', content_at: h.clock.now / 1000 })
      expect((await hello()).data.plugins.gitlab.content).toBe(true)
      h.advance(60)
      await push(report(words))
      expect(await plugin(id)).toMatchObject({ content: 'on' })
      expect((await detail(id)).items.gitlab).toEqual([{ section: 'mr', ref: '!4', project: 'g/p', title: 'Sample', lead: 'First line second line' }])
      expect((await text(id)).data.text).toBe('First line\n\nsecond line')
    })

    it('removes what was sent when it is taken back', async () => {
      await addToken()
      const id = await company()
      await allow(id, true)
      await push(report(words))
      expect((await allow(id, false)).status).toBe(200)
      expect(await plugin(id)).toMatchObject({ content: 'off' })
      expect((await detail(id)).items.gitlab).toEqual([{ section: 'mr', ref: '!4', project: 'g/p' }])
      expect(await count('office_texts')).toBe(0)
      expect((await hello()).data.plugins.gitlab.content).toBe(false)
    })

    it('needs a new passkey login to allow, none to take back, and logs both', async () => {
      const id = await company()
      h.advance(700)
      expect((await allow(id, true)).data).toEqual({ error: 'reauth' })
      expect(await count('office_plugins WHERE content_at > 0')).toBe(0)
      await h.login(key)
      await allow(id, true)
      await allow(id, false)
      const { results } = await h.db.prepare("SELECT action, target FROM audit WHERE action LIKE 'office.%' ORDER BY seq").all()
      expect(results).toEqual([{ action: 'office.content_on', target: 'acme/gitlab' }, { action: 'office.content_off', target: 'acme/gitlab' }])
    })

    it('names a connector that is too old to know about the switch', async () => {
      await addToken()
      const id = await company()
      await allow(id, true)
      await push(report())
      expect(await plugin(id)).toMatchObject({ content: 'old' })
    })
  })

  describe('connecting a computer', () => {
    const pair = (code: string) => h.call('POST', '/api/agent/office/pair', { code }, { 'Cf-Access-Jwt-Assertion': h.agentJWT, Origin: '', Cookie: '' })

    it('trades a code once for a token of that company only', async () => {
      const id = await company()
      await h.call('POST', '/api/m/office/companies', { name: 'Other' })
      await h.call('PUT', '/api/m/office/companies/2/plugins/gitlab', { link: '' })
      const { code } = (await h.call('POST', `/api/m/office/companies/${id}/code`, {})).data
      expect(code).toMatch(/^[2-9A-Z]{4}-[2-9A-Z]{4}-[2-9A-Z]{4}$/)
      const done = await pair(code.toLowerCase())
      expect(done.data.company).toBe('acme')
      expect((await detail(id)).company).toMatchObject({ paired_at: h.clock.now / 1000, seen_at: h.clock.now / 1000 })
      expect((await pair(code)).data).toEqual({ error: 'office_code' })
      expect((await push(report(), done.data.token)).status).toBe(200)
      expect((await push(report({ company: 'other' }), done.data.token)).status).toBe(404)
      expect((await hello({}, 'other', done.data.token)).status).toBe(404)
      // Another computer takes its place.
      const next = await pair((await h.call('POST', `/api/m/office/companies/${id}/code`, {})).data.code)
      expect((await push(report(), done.data.token)).status).toBe(401)
      await h.call('DELETE', `/api/m/office/companies/${id}`)
      expect((await push(report(), next.data.token)).status).toBe(401)
    })

    it('refuses an old code, and too many guesses', async () => {
      const id = await company()
      const { code } = (await h.call('POST', `/api/m/office/companies/${id}/code`, {})).data
      h.advance(601)
      expect((await pair(code)).status).toBe(403)
      let last = 0
      for (let i = 0; i < 31; i++) last = (await pair('nope')).status
      expect(last).toBe(429)
    })

    it('keeps a token made by hand working', async () => {
      await addToken()
      await company()
      expect((await hello()).data).toEqual({ plugins: { gitlab: { link: 'https://git.example.com/', content: false } } })
      expect((await push(report())).status).toBe(200)
    })

    it('shows why nothing arrives', async () => {
      await addToken()
      const id = await company()
      await hello({ gitlab: 'no_vpn', taiga: 'ready' })
      expect((await detail(id)).company).toMatchObject({ seen_at: h.clock.now / 1000, plugins: [{ step: 'no_vpn' }] })
      await hello({ gitlab: 'http://inside.example' })
      expect((await detail(id)).company.plugins[0].step).toBe('no_vpn')
    })
  })

  it('gives a second company with the same name its own id for the connector', async () => {
    await company('')
    await company('')
    expect((await h.call('GET', '/api/m/office/list')).data.companies.map((c: { slug: string }) => c.slug)).toEqual(['acme', 'acme-2'])
  })
})
