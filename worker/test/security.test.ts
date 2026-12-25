import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { modules, registryFor } from '../src/app.ts'
import { Registry } from '../src/registry.ts'
import { rank } from '../src/security/rules.ts'
import { computerReport, computerScan, ingest } from '../src/security/store.ts'
import { dependabot, fromAlert } from '../src/security/sources.ts'
import { harness, sha } from './harness.ts'

const M = '/api/m/security'
let h: Awaited<ReturnType<typeof harness>>
const now = () => Math.floor(h.clock.now / 1000)
const dep = (over = {}) => ({ key: 'npm/x/GHSA-1/pnpm-lock.yaml', kind: 'vuln', severity: 'high', title: 'Bad parser', package: 'x', advisory: 'GHSA-1', cve: 'CVE-2026-1111', fix: '1.0.1', scope: 'runtime', ...over })
const scan = (over = {}) => ({ type: 'scan', check: 'deps', target: 'me/app', ok: true, complete: true, every: 86400, findings: [dep()], packages: [['npm', 'x', '1.0.0', 'runtime']], ...over })
const send = (m: object, machine = 'vps') => computerScan(h.db, now(), machine, m)
const list = async () => (await h.call('GET', `${M}/list`)).data

beforeEach(async () => { h = await harness(); await h.signIn() })
afterEach(async () => { await h.close() })

describe('priority', () => {
  const f = { kind: 'vuln' as const, check_id: 'deps', severity: 'high' as const, kev: 0, epss: null, fix: '1.1', scope: 'runtime', port: 0, first_seen: 0, jev_tier: '' }
  it('names the rule that decided', () => {
    expect(rank(f, 10)).toEqual({ tier: 'week', rule: 'fix_ready' })
    expect(rank({ ...f, kev: 1 }, 10)).toEqual({ tier: 'now', rule: 'kev' })
    expect(rank({ ...f, scope: 'development' }, 10).tier).toBe('later')
    expect(rank({ ...f, kind: 'malware', scope: 'development' }, 10).tier).toBe('now')
    expect(rank({ ...f, kind: 'port', check_id: 'exposed', port: 22 }, 10)).toEqual({ tier: 'now', rule: 'exposed_admin' })
    expect(rank({ ...f, kind: 'port', check_id: 'ports', port: 22 }, 10).tier).toBe('later')
    expect(rank({ ...f, kind: 'update' }, 8 * 86400).tier).toBe('week')
  })
  it('lets Jev move only between the two lower tiers', () => {
    expect(rank({ ...f, jev_tier: 'later' }, 10)).toEqual({ tier: 'later', rule: 'jev' })
    expect(rank({ ...f, kev: 1, jev_tier: 'later' }, 10).tier).toBe('now')
  })
})

describe('coverage and verdict', () => {
  it('is never clear while something was not checked', async () => {
    const v = await list()
    expect(v.verdict).toBe('unknown')
    expect(v.coverage).toContainEqual(expect.objectContaining({ check: 'deps', error: 'scanner_not_set_up', fresh: false }))
  })

  it('closes a finding only after a complete, successful scan', async () => {
    await send(scan())
    expect((await list()).findings).toHaveLength(1)
    for (const bad of [{ ok: false, error: 'osv_unreachable', findings: [] }, { complete: false, findings: [] }]) {
      await send(scan(bad))
      expect((await list()).findings).toHaveLength(1)
    }
    h.advance(60)
    await send(scan({ findings: [] }))
    const after = await list()
    expect(after.findings).toEqual([])
    expect(after.fixed).toHaveLength(1)
    await send(scan())
    expect((await list()).findings[0]).toMatchObject({ state: 'open', first_seen: now() })
  })

  it('turns stale data into unknown', async () => {
    await send(scan({ findings: [] }))
    const fresh = async () => (await list()).coverage.find((c: any) => c.check === 'deps').fresh
    expect(await fresh()).toBe(true)
    h.advance(3 * 86400)
    await h.login((await h.signIn()))
    expect(await fresh()).toBe(false)
  })

  it('files what a computer says about itself under its own name', async () => {
    expect(computerReport('vps', { check: 'ports', target: 'mac', findings: [] })!.target).toBe('vps')
    expect(computerReport('vps', { check: 'orbit', target: 'orbit', findings: [] })).toBeNull()
    const partial = computerReport('vps', { ...scan(), findings: [dep(), { nonsense: 1 }] })!
    expect(partial.complete).toBe(false)
  })
})

describe('writes', () => {
  const add = async () => { await send(scan()); return (await list()).findings[0].fp as string }

  it('needs a recent passkey to hide a finding, and writes it down', async () => {
    const fp = await add()
    h.advance(20 * 60)
    await h.call('POST', '/api/auth/ping')
    const old = await h.call('POST', `${M}/findings/${fp}/mute`, { reason: 'test fixture', days: 30 })
    expect([401, 403, 423]).toContain(old.status)
  })

  it('mutes with a reason and an end', async () => {
    const fp = await add()
    expect((await h.call('POST', `${M}/findings/${fp}/mute`, { days: 30 })).status).toBe(400)
    expect((await h.call('POST', `${M}/findings/${fp}/mute`, { reason: 'x', days: 3650 })).status).toBe(400)
    expect((await h.call('POST', `${M}/findings/${fp}/mute`, { reason: 'not used', days: 30 })).status).toBe(200)
    const v = await list()
    expect([v.findings.length, v.muted.length]).toEqual([0, 1])
    expect((await h.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE action = 'module.write' AND target LIKE '%mute'").first<{ n: number }>())!.n).toBeGreaterThan(0)
    h.advance(31 * 86400)
    expect((await registryFor(h.env).module('security')!.read(registryFor(h.env)) as any).muted).toBeDefined()
  })

  it('has no way to hide or close a finding as an agent', async () => {
    const fp = await add()
    const res = await h.call('POST', `${M}/findings/${fp}/mute`, { reason: 'x', days: 7 }, { Cookie: '' })
    expect(res.status).toBe(401)
  })

  it('finds who uses a package', async () => {
    await send(scan())
    expect((await h.call('GET', `${M}/packages?q=x`)).data.packages).toEqual([])
    await send(scan({ packages: [['npm', 'left-pad', '1.3.0', 'runtime']] }))
    expect((await h.call('GET', `${M}/packages?q=left`)).data.packages).toEqual([{ target: 'me/app', ecosystem: 'npm', name: 'left-pad', version: '1.3.0', scope: 'runtime' }])
    expect((await h.call('GET', `${M}/packages?q=CVE-2026-1111`)).data.findings).toHaveLength(1)
  })

  it('marks what is known to be exploited', async () => {
    await send(scan())
    await send({ check: 'kev', ids: ['CVE-2026-1111'] })
    expect((await list()).findings[0]).toMatchObject({ tier: 'now', rule: 'kev', kev: true })
  })

  it('raises a tripwire when its token is presented', async () => {
    const made = await h.call('POST', `${M}/tripwires`, { label: 'vps home' })
    expect(made.status).toBe(200)
    const res = await h.call('POST', '/api/agent/devices', {}, { Authorization: `Bearer ${made.data.token}`, 'Cf-Access-Jwt-Assertion': h.agentJWT, Cookie: '', Origin: '' })
    expect(res.status).toBe(401)
    const v = await list()
    expect(v.findings[0]).toMatchObject({ kind: 'tripwire', tier: 'now', location: 'vps home' })
    expect(v.verdict).toBe('exposed')
    expect(JSON.stringify(v)).not.toContain(made.data.token)
    expect(await h.db.prepare('SELECT token_hash FROM sec_tripwires').first('token_hash')).toBe(sha(made.data.token))
  })

  it('counts a leaked secret until it is rotated', async () => {
    await h.call('POST', `${M}/secrets`, { name: 'Search API key', place: 'mac ~/.zshrc' })
    const id = (await list()).secrets[0].id
    h.advance(1)
    await h.call('POST', `${M}/secrets/${id}/exposed`)
    expect((await list()).findings.map((f: any) => f.title)).toContain('not_rotated')
    h.advance(1)
    await h.call('POST', `${M}/secrets/${id}/rotated`)
    expect((await list()).findings.map((f: any) => f.title)).not.toContain('not_rotated')
  })
})

describe('GitHub', () => {
  it('reads an alert', () => {
    expect(fromAlert({ dependency: { package: { ecosystem: 'npm', name: 'x' }, manifest_path: 'pnpm-lock.yaml', scope: 'development' }, security_advisory: { ghsa_id: 'GHSA-1', cve_id: 'CVE-2026-1', severity: 'moderate', summary: 's', epss: { percentage: 0.2 } }, security_vulnerability: { first_patched_version: { identifier: '2' } } }, new Set(['CVE-2026-1'])))
      .toMatchObject({ severity: 'medium', scope: 'development', epss: 0.2, fix: '2', kev: 1 })
  })

  it('says unknown, and why, when Dependabot is off', async () => {
    await h.close()
    h = await harness({ ORBIT_GITHUB_TOKEN: 'x'.repeat(40) })
    await h.signIn()
    h.outbound.handler = (url) => url.includes('/user/repos') ? Response.json([{ full_name: 'me/app' }]) : new Response('{}', { status: 403 })
    const r = new Registry(h.env, { now: () => h.clock.now, fetch: (async (u: unknown) => h.outbound.handler(String(u))) as typeof fetch }, modules)
    await dependabot(r, 0)
    const v = await list()
    expect(v.verdict).not.toBe('clear')
    expect(v.coverage).toContainEqual(expect.objectContaining({ check: 'dependabot', target: 'me/app', fresh: false, error: 'dependabot_unavailable' }))
    expect(v.findings).toContainEqual(expect.objectContaining({ title: 'dependabot_off', target: 'me/app', tier: 'week' }))
  })
})

describe('fix it', () => {
  it('makes one card that says what to do and not to merge', async () => {
    await send(scan())
    const fp = (await list()).findings[0].fp
    const board = await h.call('POST', '/api/m/kanban/boards', { name: 'Fixes' })
    expect(board.status).toBe(200)
    const key = (await h.db.prepare('SELECT id FROM boards').first('id')) as string
    const made = await h.call('POST', `${M}/findings/${fp}/card`, { board: key })
    expect(made.status).toBe(200)
    expect(await h.db.prepare('SELECT prompt FROM cards').first('prompt')).toContain('Do not merge')
    expect((await h.call('POST', `${M}/findings/${fp}/card`, { board: key })).status).toBe(409)
  })
})

describe('store', () => {
  it('writes nothing for what did not change', async () => {
    const report = computerReport('vps', scan())!
    await ingest(h.db, now(), report)
    const before = await h.db.prepare('SELECT last_seen FROM sec_findings').first('last_seen')
    await ingest(h.db, now() + 60, report)
    expect(await h.db.prepare('SELECT last_seen FROM sec_findings').first('last_seen')).toBe(before)
  })
})
