import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { checks } from '../../web/src/proof.ts'
import { harness } from './harness.ts'

let h: Awaited<ReturnType<typeof harness>>
beforeAll(async () => {
  h = await harness()
  await h.signIn()
})
afterAll(() => h.close())

const now = () => Math.floor(h.clock.now / 1000)
const list = async () => (await h.call('GET', '/api/m/proof/list')).data.items as { id: string; at: number; ok: boolean }[]
const one = async (id: string) => (await list()).find((i) => i.id === id)

describe('proof', () => {
  it('claims nothing without a record', async () => {
    expect(await list()).toEqual([])
  })

  it('keeps a success after its record is cleared, and ignores failures and empty reads', async () => {
    const at = now() - 100
    await h.db.prepare("INSERT INTO tool_calls (at, agent, connection, tool, outcome, ms, bytes) VALUES (?, 'a', 'b', 'browser_navigate', 'ok', 1, 1)").bind(at).run()
    await h.db.prepare("INSERT INTO tool_calls (at, agent, connection, tool, outcome, ms, bytes) VALUES (?, 'a', 'b', 'x', 'failed', 1, 1)").bind(now()).run()
    await h.db.prepare("INSERT INTO source_state (source, payload, ok_at, tried_at) VALUES ('t3', '{}', ?1, ?1)").bind(now()).run()
    expect((await one('agent_call'))?.at).toBe(at)
    expect((await one('browser_agent'))?.at).toBe(at)
    expect(await one('t3')).toBeUndefined()

    await h.call('POST', '/api/sources/proof/refresh')
    await h.db.prepare('DELETE FROM tool_calls').run()
    expect(await one('agent_call')).toEqual({ id: 'agent_call', at, ok: true })
  })

  it('takes the owner\'s word only for what Orbit can not see', async () => {
    const put = (id: string, ok: unknown) => h.call('PUT', `/api/m/proof/marks/${id}`, { ok })
    expect((await put('github', true)).status).toBe(404)
    expect((await put('restore', 'yes')).status).toBe(400)
    expect((await put('restore', false)).status).toBe(200)
    expect(await one('restore')).toEqual({ id: 'restore', at: now(), ok: false })
    await put('restore', null)
    expect(await one('restore')).toBeUndefined()
    const audit = await h.db.prepare("SELECT target FROM audit WHERE action = 'module.write' AND target LIKE '%/proof/marks/restore'").all()
    expect(audit.results.length).toBeGreaterThan(0)
  })

  it('is closed without a session and while switched off', async () => {
    expect((await h.call('GET', '/api/m/proof/list', undefined, { Cookie: '' })).status).toBe(401)
    await h.call('PUT', '/api/modules/proof', { enabled: false })
    expect((await h.call('PUT', '/api/m/proof/marks/restore', { ok: true })).status).toBe(403)
    expect(checks.length).toBeGreaterThan(20)
  })
})
