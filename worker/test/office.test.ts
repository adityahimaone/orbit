import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { harness, sha } from './harness.ts'

let h: Awaited<ReturnType<typeof harness>>
beforeEach(async () => { h = await harness(); await h.signIn() })
afterEach(async () => { await h.close() })

const TOKEN = 'o'.repeat(43)
const addToken = (scopes = 'office') => h.db.prepare('INSERT INTO agent_tokens (id, label, token_hash, created_at, scopes) VALUES (?,?,?,0,?)').bind(scopes, 'office', sha(TOKEN), scopes).run()
const push = (body: unknown) => h.call('POST', '/api/agent/office', body, { 'Cf-Access-Jwt-Assertion': h.agentJWT, Authorization: `Bearer ${TOKEN}`, Origin: '', Cookie: '' })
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
    expect((await detail(id)).items.gitlab).toEqual([{ section: 'mr', ref: '!4', title: 'Sample' }])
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
    for (const table of ['office_companies', 'office_plugins', 'office_data']) expect(await count(table)).toBe(0)
    expect((await push(report())).status).toBe(404)
  })

  it('gives a second company with the same name its own id for the connector', async () => {
    await company('')
    await company('')
    expect((await h.call('GET', '/api/m/office/list')).data.companies.map((c: { slug: string }) => c.slug)).toEqual(['acme', 'acme-2'])
  })
})
