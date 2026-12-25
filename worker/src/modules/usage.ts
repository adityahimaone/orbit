// How much of the free limits is used, from Cloudflare's GraphQL Analytics API and GitHub's
// billing API. Read only. Each service is asked on its own, so one that fails hides only itself.
import { demoMode, type Env } from '../env.ts'
import type { Item, Module, Registry, State } from '../registry.ts'
import { getJSON } from './fetch.ts'
import { CutOff } from '../upstreams.ts'

const GRAPHQL = 'https://api.cloudflare.com/client/v4/graphql'
const GITHUB = 'https://api.github.com'
/** Cloudflare keeps 31 days. Orbit keeps a year. */
const DAYS = 31
const KEEP_DAYS = 400

/** The free limits, from Cloudflare's pricing pages on 2026-12-25. */
export const limits: { metric: string; limit: number; per: 'day' | 'month' | 'total' }[] = [
  { metric: 'd1.rowsWritten', limit: 100_000, per: 'day' },
  { metric: 'd1.rowsRead', limit: 5_000_000, per: 'day' },
  { metric: 'd1.bytes', limit: 5e9, per: 'total' },
  { metric: 'workers.requests', limit: 100_000, per: 'day' },
  { metric: 'do.requests', limit: 100_000, per: 'day' },
  { metric: 'do.rowsWritten', limit: 100_000, per: 'day' },
  { metric: 'do.rowsRead', limit: 5_000_000, per: 'day' },
  { metric: 'do.bytes', limit: 5e9, per: 'total' },
  { metric: 'r2.classA', limit: 1_000_000, per: 'month' },
  { metric: 'r2.classB', limit: 10_000_000, per: 'month' },
  { metric: 'r2.bytes', limit: 1e10, per: 'total' },
]
/** The names in alerts. They are product terms, the same in both languages. */
const NAMES: Record<string, string> = {
  'd1.rowsWritten': 'D1 rows written', 'd1.rowsRead': 'D1 rows read', 'd1.bytes': 'D1 storage', 'workers.requests': 'Workers requests',
  'do.requests': 'Durable Object requests', 'do.rowsWritten': 'Durable Object rows written', 'do.rowsRead': 'Durable Object rows read',
  'do.bytes': 'Durable Object storage', 'r2.classA': 'R2 class A operations', 'r2.classB': 'R2 class B operations', 'r2.bytes': 'R2 storage',
}

/** R2 bills writes and lists as class A, reads as class B, and deletes not at all. */
const CLASS_B = /^(Head|Get|UsageSummary)/
const FREE_OPS = /^(Delete|AbortMultipartUpload)/

export type Query = { query: string; runs: number; rowsRead: number; rowsWritten: number; rowsReturned: number; ms: number }
export type Status = { errors: Record<string, string>; writes: Query[]; reads: Query[] }
type Day = Record<string, number | Record<string, number>>
type Days = Map<string, Day>

const dayOf = (at: number) => new Date(at * 1000).toISOString().slice(0, 10)

async function graphql<T>(reg: Registry, dataset: string, body: string): Promise<T[]> {
  let res: Response
  try {
    res = await reg.upstreams.run('cf-graphql', () => reg.deps.fetch(GRAPHQL, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(15_000),
      headers: { Authorization: `Bearer ${reg.env.ORBIT_CF_ANALYTICS_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: `{ viewer { accounts(filter: {accountTag: ${JSON.stringify(reg.env.ORBIT_CF_ACCOUNT_ID)}}) { ${dataset}${body} } } }` }),
    }))
  } catch (e) {
    if (e instanceof CutOff) throw e
    throw new Error('unreachable')
  }
  if (res.status !== 200) throw new Error(`status ${res.status}`)
  const out = (await res.json()) as { data?: { viewer?: { accounts?: Record<string, T[]>[] } }; errors?: { message?: string }[] | null }
  const rows = out.data?.viewer?.accounts?.[0]?.[dataset]
  if (out.errors?.length || !rows) throw new Error(String(out.errors?.[0]?.message ?? 'no data').slice(0, 200))
  return rows
}

type Row = { sum?: Record<string, number>; max?: Record<string, number>; dimensions?: Record<string, string> }

/** Adds the rows of one dataset into the days, per metric, with a split by name. */
function add(days: Days, rows: Row[], fields: { metric: string; from: 'sum' | 'max'; field: string | string[]; only?: (r: Row) => boolean }[], by?: string) {
  for (const r of rows) {
    const day = days.get(r.dimensions?.date ?? '')
    if (!day) continue
    for (const f of fields) {
      if (f.only && !f.only(r)) continue
      const value = [f.field].flat().reduce((n, k) => n + (Number(r[f.from]?.[k]) || 0), 0)
      day[f.metric] = ((day[f.metric] as number) ?? 0) + value
      const name = by && r.dimensions?.[by]
      if (name && value) {
        const split = (day[`by:${f.metric}`] ??= {}) as Record<string, number>
        split[name] = (split[name] ?? 0) + value
      }
    }
  }
}

/** Every requested day gets every metric of a dataset that answered, so a quiet day reads 0. */
const zero = (days: Days, metrics: string[]) => { for (const d of days.values()) for (const m of metrics) d[m] ??= 0 }

async function cloudflare(reg: Registry, days: Days, errors: Record<string, string>) {
  if (!/^[0-9a-f]{32}$/.test(reg.env.ORBIT_CF_ACCOUNT_ID ?? '')) throw new Error('ORBIT_CF_ACCOUNT_ID is not set')
  const since = [...days.keys()][0], until = [...days.keys()].at(-1)!
  const range = `limit: 10000, filter: {date_geq: ${JSON.stringify(since)}, date_leq: ${JSON.stringify(until)}}`
  type Spec = { id: string; dataset: string; select: string; fields: Parameters<typeof add>[2]; by?: string }
  const specs: Spec[] = [
    { id: 'd1', dataset: 'd1AnalyticsAdaptiveGroups', select: 'sum { rowsRead rowsWritten readQueries writeQueries } dimensions { date databaseId }', by: 'databaseId',
      fields: ['rowsRead', 'rowsWritten', 'readQueries', 'writeQueries'].map((f) => ({ metric: `d1.${f}`, from: 'sum' as const, field: f })) },
    { id: 'd1.size', dataset: 'd1StorageAdaptiveGroups', select: 'max { databaseSizeBytes } dimensions { date databaseId }', by: 'databaseId',
      fields: [{ metric: 'd1.bytes', from: 'max', field: 'databaseSizeBytes' }] },
    { id: 'workers', dataset: 'workersInvocationsAdaptive', select: 'sum { requests errors subrequests } dimensions { date scriptName }', by: 'scriptName',
      fields: ['requests', 'errors', 'subrequests'].map((f) => ({ metric: `workers.${f}`, from: 'sum' as const, field: f })) },
    { id: 'do', dataset: 'durableObjectsInvocationsAdaptiveGroups', select: 'sum { requests } dimensions { date scriptName }', by: 'scriptName',
      fields: [{ metric: 'do.requests', from: 'sum', field: 'requests' }] },
    { id: 'do.rows', dataset: 'durableObjectsPeriodicGroups', select: 'sum { rowsRead rowsWritten } dimensions { date }',
      fields: ['rowsRead', 'rowsWritten'].map((f) => ({ metric: `do.${f}`, from: 'sum' as const, field: f })) },
    { id: 'do.size', dataset: 'durableObjectsStorageGroups', select: 'max { storedBytes } dimensions { date }', fields: [{ metric: 'do.bytes', from: 'max', field: 'storedBytes' }] },
    { id: 'r2', dataset: 'r2OperationsAdaptiveGroups', select: 'sum { requests } dimensions { date actionType bucketName }', by: 'bucketName',
      fields: [
        { metric: 'r2.classA', from: 'sum', field: 'requests', only: (r) => !CLASS_B.test(r.dimensions?.actionType ?? '') && !FREE_OPS.test(r.dimensions?.actionType ?? '') },
        { metric: 'r2.classB', from: 'sum', field: 'requests', only: (r) => CLASS_B.test(r.dimensions?.actionType ?? '') },
      ] },
    { id: 'r2.size', dataset: 'r2StorageAdaptiveGroups', select: 'max { payloadSize metadataSize objectCount } dimensions { date bucketName }', by: 'bucketName',
      fields: [{ metric: 'r2.bytes', from: 'max', field: ['payloadSize', 'metadataSize'] }, { metric: 'r2.objects', from: 'max', field: 'objectCount' }] },
  ]
  await Promise.all(specs.map(async (s) => {
    try {
      add(days, await graphql<Row>(reg, s.dataset, `(${range}) { ${s.select} }`), s.fields, s.by)
      zero(days, s.fields.filter((f) => f.from === 'sum').map((f) => f.metric))
    } catch (e) {
      errors[s.id] = (e as Error).message
    }
  }))
}

type QueryRow = { count: number; sum: { rowsRead: number; rowsWritten: number; rowsReturned: number; queryDurationMs: number }; dimensions: { query: string } }

/** The statements that wrote and read the most in the last day. Cloudflare does not keep their parameters. */
async function queries(reg: Registry, order: 'rowsRead' | 'rowsWritten'): Promise<Query[]> {
  const hour = (at: number) => `${new Date(at * 1000).toISOString().slice(0, 13)}:00:00Z`
  const rows = await graphql<QueryRow>(reg, 'd1QueriesAdaptiveGroups', `(limit: 8, filter: {datetimeHour_geq: "${hour(reg.now() - 86400)}", datetimeHour_leq: "${hour(reg.now())}"}, orderBy: [sum_${order}_DESC]) { count sum { rowsRead rowsWritten rowsReturned queryDurationMs } dimensions { query } }`)
  return rows.filter((r) => r.sum[order] > 0).map((r) => ({ query: String(r.dimensions.query).slice(0, 300), runs: r.count, rowsRead: r.sum.rowsRead, rowsWritten: r.sum.rowsWritten, rowsReturned: r.sum.rowsReturned, ms: r.sum.queryDurationMs }))
}

/** This month's GitHub usage. Needs the "Plan" read permission on the token Orbit already has. */
async function github(reg: Registry, days: Days) {
  const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'orbit' }
  const user = await getJSON<{ login: string }>(reg, `${GITHUB}/user`, reg.env.ORBIT_GITHUB_TOKEN!, headers)
  const now = new Date(reg.now() * 1000)
  const out = await getJSON<{ usageItems?: { date: string; product: string; unitType: string; quantity: number }[] }>(reg,
    `${GITHUB}/users/${encodeURIComponent(user.login)}/settings/billing/usage?year=${now.getUTCFullYear()}&month=${now.getUTCMonth() + 1}`, reg.env.ORBIT_GITHUB_TOKEN!, headers)
  for (const i of out.usageItems ?? []) {
    const day = days.get(String(i.date).slice(0, 10))
    const metric = /^actions$/i.test(i.product) && /minute/i.test(i.unitType) ? 'github.actionsMinutes' : null
    if (day && metric) day[metric] = ((day[metric] as number) ?? 0) + (Number(i.quantity) || 0)
  }
}

async function save(reg: Registry, days: Days) {
  // json_patch keeps what an earlier run found when a part failed this time.
  const put = reg.db.prepare('INSERT INTO usage_days VALUES (?,?) ON CONFLICT(day) DO UPDATE SET data = json_patch(data, excluded.data) WHERE data <> json_patch(data, excluded.data)')
  const stmts = [...days].filter(([, d]) => Object.keys(d).length).map(([day, d]) => put.bind(day, JSON.stringify(d)))
  await reg.db.batch([...stmts, reg.db.prepare('DELETE FROM usage_days WHERE day < ?').bind(dayOf(reg.now() - KEEP_DAYS * 86400))])
}

const emptyDays = (now: number): Days => new Map(Array.from({ length: DAYS }, (_, i) => [dayOf(now - (DAYS - 1 - i) * 86400), {} as Day]))

function demo(days: Days): Status {
  let n = 0
  for (const d of days.values()) {
    n++
    Object.assign(d, { 'by:d1.rowsRead': { orbit: 300_000 + ((n * 4231) % 90_000), portfolio: 80_000 }, 'by:d1.bytes': { orbit: 1_900_000 + n * 38_000, portfolio: 500_000 + n * 2_000 }, 'by:r2.bytes': { 'orbit-backup': 38_000_000 + n * 1_000_000 }, 'by:r2.classA': { 'orbit-backup': 40 + (n % 7) }, 'by:r2.classB': { 'orbit-backup': 120 + (n % 11) }, 'd1.rowsWritten': 12_000 + ((n * 7919) % 9000) + (n > 24 ? 30_000 : 0), 'd1.rowsRead': 380_000 + ((n * 4231) % 90_000), 'd1.bytes': 2_400_000 + n * 40_000, 'workers.requests': 4_100 + ((n * 977) % 1800), 'workers.errors': n % 9 === 0 ? 3 : 0, 'do.requests': 700 + ((n * 131) % 300), 'r2.classA': 40 + (n % 7), 'r2.classB': 120 + (n % 11), 'r2.bytes': 38_000_000 + n * 1_000_000, 'github.actionsMinutes': 8 + (n % 5), 'by:d1.rowsWritten': { orbit: 11_000 + ((n * 7919) % 9000), portfolio: 1000 } })
  }
  return { errors: {}, writes: [{ query: 'INSERT INTO probe_minutes VALUES (?,?) ON CONFLICT(at) DO UPDATE SET data = excluded.data', runs: 1440, rowsRead: 0, rowsWritten: 1440, rowsReturned: 0, ms: 180 }], reads: [{ query: 'SELECT * FROM monitors ORDER BY position, name', runs: 1440, rowsRead: 77_760, rowsWritten: 0, rowsReturned: 12_960, ms: 310 }] }
}

async function load(reg: Registry): Promise<Status> {
  const days = emptyDays(reg.now())
  if (demoMode(reg.env)) {
    const status = demo(days)
    await save(reg, days)
    return status
  }
  const status: Status = { errors: {}, writes: [], reads: [] }
  if (reg.env.ORBIT_CF_ANALYTICS_TOKEN) {
    await cloudflare(reg, days, status.errors)
    for (const [key, order] of [['writes', 'rowsWritten'], ['reads', 'rowsRead']] as const) {
      try { status[key] = await queries(reg, order) } catch (e) { status.errors['d1.queries'] = (e as Error).message }
    }
  }
  if (reg.env.ORBIT_GITHUB_TOKEN) {
    try { await github(reg, days) } catch (e) { status.errors.github = (e as Error).message }
  }
  await save(reg, days)
  // Nothing answered at all: that is a failed sync, not an empty one.
  if (Object.keys(status.errors).length && [...days.values()].every((d) => !Object.keys(d).length)) throw new Error(`usage: ${Object.entries(status.errors)[0].join(': ')}`)
  return status
}

function sources(env: Env) {
  if (!demoMode(env) && !env.ORBIT_CF_ANALYTICS_TOKEN) return []
  return [{ name: 'usage', interval: 900, cost: 11, staleAfter: 2700, fetch: async (reg: Registry) => ({ payload: await load(reg), at: reg.now() }) }]
}

async function rows(reg: Registry, since: string) {
  const { results } = await reg.db.prepare('SELECT day, data FROM usage_days WHERE day >= ? ORDER BY day').bind(since).all<{ day: string; data: string }>()
  return results.map((r) => ({ day: r.day, data: JSON.parse(r.data) as Day }))
}

/** Today's use of each daily limit, this month's of each monthly one, the latest size of each store. */
export function used(days: { day: string; data: Day }[], today: string) {
  const month = today.slice(0, 7)
  return limits.map((l) => {
    const seen = days.filter((d) => typeof d.data[l.metric] === 'number')
    const value = l.per === 'day' ? (seen.find((d) => d.day === today)?.data[l.metric] as number | undefined)
      : l.per === 'month' ? (seen.some((d) => d.day.startsWith(month)) ? seen.filter((d) => d.day.startsWith(month)).reduce((n, d) => n + (d.data[l.metric] as number), 0) : undefined)
        : (seen.at(-1)?.data[l.metric] as number | undefined)
    return { ...l, used: value ?? null }
  })
}

async function view(reg: Registry) {
  const source = sources(reg.env)[0]
  const states: State[] = []
  let status: Status = { errors: {}, writes: [], reads: [] }
  if (source) {
    const { payload, ...meta } = await reg.state(source)
    states.push(meta)
    if (payload) status = payload as Status
  }
  const days = await rows(reg, dayOf(reg.now() - 365 * 86400))
  return { configured: !!source, sources: states, limits: used(days, dayOf(reg.now())), days, ...status }
}

async function attention(reg: Registry) {
  const source = sources(reg.env)[0]
  if (!source) return []
  const out: Item[] = []
  const s = await reg.state(source)
  if (s.state === 'stale' || (s.state === 'never' && s.error)) out.push({ key: 'usage:source', module: 'usage', severity: 'warn', code: 'source_failed', params: { source: 'usage' }, detail: s.error })
  // Old numbers say nothing about today.
  if (s.state !== 'live') return out
  const today = dayOf(reg.now())
  for (const l of used(await rows(reg, `${today.slice(0, 7)}-01`), today)) {
    if (l.used === null) continue
    const pct = Math.floor((l.used / l.limit) * 100)
    if (pct >= 70) out.push({ key: `usage:${l.metric}`, module: 'usage', severity: pct >= 90 ? 'danger' : 'warn', code: 'usage_high', params: { name: NAMES[l.metric], pct } })
  }
  return out
}

export const usage: Module = {
  id: 'usage',
  sources,
  read: view,
  attention,
  alerts: true,
  settled: async (reg) => {
    const source = sources(reg.env)[0]
    if (!source) return 'gone'
    const s = await reg.state(source)
    return s.state === 'live' && !s.error ? 'ok' : 'unknown'
  },
}
