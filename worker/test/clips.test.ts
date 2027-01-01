import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { harness } from './harness.ts'

const M = '/api/m/devices/clipboard'
let h: Awaited<ReturnType<typeof harness>>
let sent: unknown[]
let answer: unknown
beforeEach(async () => {
  h = await harness()
  await h.signIn()
  sent = []
  answer = { type: 'result', result: { clips: [{ kind: 'text', text: 'rahasia dapur', bytes: 13, at: 1 }] } }
  h.env.LINK = { idFromName: (n: string) => n, get: () => ({ fetch: async (_: string, init: RequestInit) => { sent.push(JSON.parse(String(init.body))); return Response.json(answer) } }) } as unknown as DurableObjectNamespace
  await h.db.prepare("INSERT INTO machines (id, name, public_key, created_at) VALUES ('mac', 'Mac', 'k', 1)").run()
})
afterEach(async () => { await h.close() })

describe('clipboard search', () => {
  it('asks the computer and keeps neither the words nor the answer', async () => {
    const res = await h.call('POST', M, { machine: 'mac', q: 'dapur' })
    expect((res.data as { clips: unknown[] }).clips).toHaveLength(1)
    expect(sent).toEqual([{ query: 'dapur' }])
    const log = (await h.db.prepare("SELECT * FROM audit WHERE action = 'clipboard.search'").all()).results
    expect(log).toHaveLength(1)
    expect(JSON.stringify(log)).not.toMatch(/dapur/)
  })

  it('needs a fresh passkey', async () => {
    h.advance(600)
    expect((await h.call('POST', M, { machine: 'mac', q: '' })).data.error).toBe('reauth')
    expect(sent).toHaveLength(0)
  })

  it('refuses a computer that is switched off, and passes on why a computer said no', async () => {
    answer = { type: 'error', code: 'clipboard_off' }
    expect((await h.call('POST', M, { machine: 'mac', q: '' })).data.error).toBe('clipboard_off')
    await h.db.prepare('UPDATE machines SET enabled = 0').run()
    expect((await h.call('POST', M, { machine: 'mac', q: '' })).status).toBe(404)
  })
})
