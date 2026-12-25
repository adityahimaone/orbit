import { afterEach, beforeEach, expect, it } from 'vitest'
import { harness } from './harness.ts'

const M = '/api/m/tools'
let h: Awaited<ReturnType<typeof harness>>

beforeEach(async () => {
  h = await harness({ ORBIT_VAULT_KEY: 'ab'.repeat(32) })
  await h.signIn()
})
afterEach(async () => { await h.close() })

const form = (over = {}) => ({ name: 'Codex', connections: [], enabled: true, expires_at: null, ...over })
const stored = async () => (await h.db.prepare('SELECT client FROM agents').first<{ client: string }>())!.client

it('keeps which assistant a connection was made for, and takes only known ones', async () => {
  expect((await h.call('POST', `${M}/agents`, form({ client: 'netscape' }))).data).toEqual({ error: 'invalid_input' })
  expect((await h.call('POST', `${M}/agents`, form({ client: 'codex' }))).status).toBe(200)
  expect(await stored()).toBe('codex')
  expect((await h.call('PUT', `${M}/agents/codex`, form({ client: 'opencode' }))).status).toBe(200)
  expect(await stored()).toBe('opencode')
  expect((await h.call('GET', `${M}/list`)).data.agents[0].client).toBe('opencode')
})
