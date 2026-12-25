import { afterEach, beforeEach, expect, it } from 'vitest'
import { harness } from './harness.ts'

let h: Awaited<ReturnType<typeof harness>>
beforeEach(async () => { h = await harness(); await h.signIn() })
afterEach(async () => { await h.close() })

const get = async () => (await h.call('GET', '/api/version')).data
const deployed = (sha: string, at: number) => h.db.prepare('INSERT INTO deploys VALUES (?, ?) ON CONFLICT(sha) DO UPDATE SET at = excluded.at').bind(sha, at).run()

it('says when older code than the last deploy is live', async () => {
  h.env.ORBIT_COMMIT = 'a'.repeat(40)
  expect(await get()).toEqual({ commit: 'aaaaaaa', latest: '', stale: false })
  await deployed('a'.repeat(40), 1)
  expect(await get()).toMatchObject({ stale: false })
  await deployed('b'.repeat(40), 2)
  expect(await get()).toEqual({ commit: 'aaaaaaa', latest: 'bbbbbbb', stale: true })
  h.env.ORBIT_COMMIT = 'c'.repeat(40) // going live, not recorded yet
  expect(await get()).toMatchObject({ stale: false })
})
