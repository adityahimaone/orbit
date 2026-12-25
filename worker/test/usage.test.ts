import { afterEach, describe, expect, it } from 'vitest'
import { harness } from './harness.ts'

const env = { ORBIT_CF_ANALYTICS_TOKEN: 'analytics-token', ORBIT_CF_ACCOUNT_ID: 'a'.repeat(32) }
let h: Awaited<ReturnType<typeof harness>>
afterEach(async () => { await h?.close() })

const answer = (dataset: string, rows: unknown[]) => new Response(JSON.stringify({ data: { viewer: { accounts: [{ [dataset]: rows }] } }, errors: null }), { headers: { 'Content-Type': 'application/json' } })

/** Cloudflare with a D1 that wrote `written` rows today, and a Durable Object dataset it does not know. */
function cloudflare(written: number, seen: string[] = []) {
  h.outbound.handler = (url, init) => {
    expect(url).toBe('https://api.cloudflare.com/client/v4/graphql')
    expect((init!.headers as Record<string, string>).Authorization).toBe('Bearer analytics-token')
    const { query } = JSON.parse(init!.body as string) as { query: string }
    const dataset = /accounts\([^)]*\) \{ (\w+)/.exec(query)![1]
    seen.push(dataset)
    if (dataset === 'd1AnalyticsAdaptiveGroups') return answer(dataset, [{ sum: { rowsRead: 500, rowsWritten: written, readQueries: 5, writeQueries: 6 }, dimensions: { date: '2026-12-24', databaseId: 'db-1' } }])
    if (dataset === 'r2OperationsAdaptiveGroups') return answer(dataset, ['PutObject', 'GetObject', 'DeleteObject'].map((actionType) => ({ sum: { requests: 10 }, dimensions: { date: '2026-12-24', actionType, bucketName: 'backups' } })))
    if (dataset === 'durableObjectsPeriodicGroups') return new Response(JSON.stringify({ data: null, errors: [{ message: 'unknown field "rowsRead"' }] }))
    return answer(dataset, [])
  }
}

const start = async () => {
  h = await harness(env)
  await h.signIn()
}
const sync = () => h.call('POST', '/api/sources/usage/refresh')
const view = async () => (await h.call('GET', '/api/m/usage/list')).data

describe('usage', () => {
  it('keeps a row a day, splits it by name, and shows one failed part alone', async () => {
    await start()
    cloudflare(1200)
    await sync()
    const v = await view()
    expect(v.errors).toEqual({ 'do.rows': 'unknown field "rowsRead"' })
    const today = v.days.find((d: { day: string }) => d.day === '2026-12-24').data
    expect(today).toMatchObject({ 'd1.rowsWritten': 1200, 'r2.classA': 10, 'r2.classB': 10, 'by:d1.rowsWritten': { 'db-1': 1200 } })
    expect(today['do.rowsRead']).toBeUndefined()
    expect(v.days).toHaveLength(31)
    expect(v.limits.find((l: { metric: string }) => l.metric === 'd1.rowsWritten')).toMatchObject({ used: 1200, limit: 100_000 })
    expect(v.limits.find((l: { metric: string }) => l.metric === 'do.rowsRead').used).toBeNull()
    expect((await h.call('GET', '/api/attention')).data.filter((i: { module: string }) => i.module === 'usage')).toEqual([])
  })

  it('raises an item at 70 and 90 percent of a free limit', async () => {
    await start()
    const items = async () => (await h.call('GET', '/api/attention')).data.filter((i: { module: string }) => i.module === 'usage')
    cloudflare(72_000)
    await sync()
    expect(await items()).toEqual([expect.objectContaining({ code: 'usage_high', severity: 'warn', params: { name: 'D1 rows written', pct: 72 } })])
    cloudflare(95_000)
    await sync()
    expect(await items()).toEqual([expect.objectContaining({ severity: 'danger' })])
  })

  it('reports a sync that nothing answered as failed, without the token', async () => {
    await start()
    h.outbound.handler = () => new Response('no', { status: 403 })
    await sync()
    const v = await view()
    expect(v.sources[0]).toMatchObject({ state: 'never', error: expect.stringContaining('status 403') })
    expect(JSON.stringify(v)).not.toContain('analytics-token')
  })

  it('asks nothing when no token is set', async () => {
    h = await harness()
    await h.signIn()
    await h.app.scheduled(h.env)
    expect(h.outbound.calls.filter((u) => u.includes('graphql'))).toEqual([])
    expect((await view()).configured).toBe(false)
  })
})
