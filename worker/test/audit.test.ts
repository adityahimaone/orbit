import { afterEach, beforeEach, expect, it } from 'vitest'
import { chainHash, intact, record } from '../src/audit.ts'
import { harness } from './harness.ts'

let h: Awaited<ReturnType<typeof harness>>
beforeEach(async () => { h = await harness() })
afterEach(async () => { await h.close() })

it('hashes exactly like the Go server, so imported entries verify', () => {
  // Generated with encoding/json + sha256 over the same input.
  expect(chainHash('abc', 2, 1700000000, 'owner', 'module.write', 'PUT /x <a&b> "é" \u2028\n')).toBe('80fe831f06292b212a486632cd3a40feacbf98ec31c886ef23bd2ee5b0ac5f0a')
})

it('chains, stays linear under concurrency, and is append-only', async () => {
  await Promise.all(['a', 'b', 'c', 'd'].map((x) => record(h.db, 1, 'owner', x, '')))
  expect(await intact(h.db)).toBe(true)
  await expect(h.db.prepare("UPDATE audit SET action = 'x' WHERE seq = 2").run()).rejects.toThrow(/append-only/)
  await expect(h.db.prepare('DELETE FROM audit WHERE seq = 2').run()).rejects.toThrow(/append-only/)
  await h.db.prepare('DROP TRIGGER audit_no_update').run()
  await h.db.prepare("UPDATE audit SET action = 'x' WHERE seq = 2").run()
  expect(await intact(h.db)).toBe(false)
})

it('does nothing when the entry can not be written', async () => {
  await h.signIn()
  await h.db.prepare("CREATE TRIGGER audit_down BEFORE INSERT ON audit BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END").run()
  expect((await h.call('PUT', '/api/modules/github', { enabled: false })).status).toBe(500)
  expect((await h.call('GET', '/api/modules')).data.find((m: any) => m.id === 'github').enabled).toBe(true)
})
