import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { powerOffer } from '../src/power.ts'
import { harness } from './harness.ts'

const M = '/api/m/devices/power/vps/pc'
let h: Awaited<ReturnType<typeof harness>>
let sent: unknown[]
beforeEach(async () => {
  h = await harness()
  await h.signIn()
  sent = []
  h.env.LINK = { idFromName: (n: string) => n, get: () => ({ fetch: async (_: string, init: RequestInit) => { sent.push(JSON.parse(String(init.body))); return Response.json({ type: 'result', result: { busy: 'on' } }) } }) } as unknown as DurableObjectNamespace
  await h.db.prepare("INSERT INTO machines (id, name, public_key, created_at, power) VALUES ('vps', 'VPS', 'k', 1, ?)").bind(JSON.stringify([{ id: 'pc', device: 'windows', actions: ['on', 'cut'], energy: false }])).run()
})
afterEach(async () => { await h.close() })

describe('power', () => {
  it('keeps only names and known buttons of an offer', () => {
    expect(powerOffer([{ id: 'pc', device: 'windows', actions: ['cut', 'on'], on: ['/bin/x'] }])).toEqual([{ id: 'pc', device: 'windows', actions: ['on', 'cut'], energy: false }])
    for (const bad of [{}, [{ id: 'PC', device: 'w', actions: [] }], [{ id: 'pc', device: 'w', actions: ['rm'] }]]) expect(powerOffer(bad)).toBeNull()
  })

  it('sends only what was offered, after a fresh passkey', async () => {
    expect((await h.call('POST', `${M}/on`)).data).toEqual({ busy: 'on' })
    expect(sent).toEqual([{ target: 'pc', action: 'on' }])
    expect((await h.call('POST', `${M}/shutdown`)).status).toBe(404)
    expect((await h.call('POST', '/api/m/devices/power/vps/tv/on')).status).toBe(404)
    h.advance(600)
    expect((await h.call('POST', `${M}/on`)).data.error).toBe('reauth')
    expect(sent).toHaveLength(1)
  })

  it('cuts the outlet only when the name of the computer is typed', async () => {
    expect((await h.call('POST', `${M}/cut`, {})).data.error).toBe('confirm_name')
    expect((await h.call('POST', `${M}/cut`, { confirm: 'macbook' })).data.error).toBe('confirm_name')
    expect(sent).toHaveLength(0)
    expect((await h.call('POST', `${M}/cut`, { confirm: 'Windows' })).status).toBe(200)
    expect(sent).toEqual([{ target: 'pc', action: 'cut' }])
  })

  it('is gone with the module or the computer switched off, and is logged', async () => {
    await h.call('POST', `${M}/on`)
    expect((await h.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE target LIKE '%power/vps/pc/on'").first<{ n: number }>())!.n).toBe(1)
    await h.db.prepare('UPDATE machines SET enabled = 0').run()
    expect((await h.call('POST', `${M}/on`)).status).toBe(404)
  })
})
