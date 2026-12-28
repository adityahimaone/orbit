// What Cloudflare knows about one app: requests, errors and CPU time of its Worker, the traffic
// of its hostname, and its deploys. Asked when somebody opens the app, so nothing is stored:
// Cloudflare keeps at least 31 days itself. Read only.
import { demoMode } from './env.ts'
import type { Registry } from './registry.ts'

const API = 'https://api.cloudflare.com/client/v4'
const HOUR = 3600
// The dimension names of each dataset give the size of one chart point.
const RANGES: Record<string, { span: number; step: number; by: 'datetimeFiveMinutes' | 'datetimeHour' }> = {
  '1h': { span: HOUR, step: 300, by: 'datetimeFiveMinutes' }, '24h': { span: 24 * HOUR, step: HOUR, by: 'datetimeHour' },
  '7d': { span: 7 * 24 * HOUR, step: HOUR, by: 'datetimeHour' }, '30d': { span: 30 * 24 * HOUR, step: HOUR, by: 'datetimeHour' },
}

export const analyticsReady = (reg: Registry) => !!reg.env.ORBIT_CF_ANALYTICS_TOKEN && /^[0-9a-f]{32}$/.test(reg.env.ORBIT_CF_ACCOUNT_ID ?? '')

const iso = (at: number) => new Date(at * 1000).toISOString().replace('.000', '')

async function graphql(reg: Registry, query: string): Promise<any> {
  const res = await reg.upstreams.run('cf-graphql', () => reg.deps.fetch(`${API}/graphql`, {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10_000),
    headers: { Authorization: `Bearer ${reg.env.ORBIT_CF_ANALYTICS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  }))
  if (res.status !== 200) throw new Error(`cloudflare graphql: status ${res.status}`)
  const out = (await res.json()) as { data?: { viewer?: any }; errors?: { message?: string }[] | null }
  if (out.errors?.length || !out.data?.viewer) throw new Error(String(out.errors?.[0]?.message ?? 'no data').slice(0, 200))
  return out.data.viewer
}

const account = (reg: Registry, body: string) => graphql(reg, `{ viewer { accounts(filter: {accountTag: ${JSON.stringify(reg.env.ORBIT_CF_ACCOUNT_ID)}}) { ${body} } } }`).then((v) => v.accounts?.[0] ?? {})

/** [time, requests, errors, CPU ms at p50, CPU ms at p99] per step. */
export type WorkerPoint = [number, number | null, number | null, number | null, number | null]
/** [time, requests, visits, bytes] per step. */
export type ZonePoint = [number, number | null, number | null, number | null]

function grid(now: number, range: string) {
  const r = RANGES[range]
  const end = now - (now % r.step)
  const times: number[] = []
  for (let t = end - r.span + r.step; t <= end; t += r.step) times.push(t)
  return { ...r, times, from: times[0], to: now }
}

export async function workerSeries(reg: Registry, script: string, range: string): Promise<WorkerPoint[]> {
  const g = grid(reg.now(), range)
  if (demoMode(reg.env)) return g.times.map((t, i) => [t, 40 + ((i * 37) % 90), i % 11 === 5 ? 3 : 0, 4 + (i % 3), 18 + (i % 7)])
  const a = await account(reg, `workersInvocationsAdaptive(limit: 10000, filter: {scriptName: ${JSON.stringify(script)}, datetime_geq: "${iso(g.from)}", datetime_leq: "${iso(g.to)}"}) { sum { requests errors } quantiles { cpuTimeP50 cpuTimeP99 } dimensions { ${g.by} } }`)
  const rows = new Map<number, any>((a.workersInvocationsAdaptive ?? []).map((r: any) => [Date.parse(r.dimensions[g.by]) / 1000, r]))
  // Cloudflare leaves out quiet periods: no requests is a known zero, CPU time is then unknown.
  return g.times.map((t) => { const r = rows.get(t); return [t, r?.sum.requests ?? 0, r?.sum.errors ?? 0, r ? r.quantiles.cpuTimeP50 / 1000 : null, r ? r.quantiles.cpuTimeP99 / 1000 : null] })
}

export async function zoneSeries(reg: Registry, zone: string, host: string, range: string): Promise<ZonePoint[]> {
  const g = grid(reg.now(), range)
  if (demoMode(reg.env)) return g.times.map((t, i) => [t, 60 + ((i * 53) % 120), 12 + (i % 9), 200_000 + ((i * 7919) % 900_000)])
  const by = g.by
  const v = await graphql(reg, `{ viewer { zones(filter: {zoneTag: ${JSON.stringify(zone)}}) { httpRequestsAdaptiveGroups(limit: 10000, filter: {clientRequestHTTPHost: ${JSON.stringify(host)}, requestSource: "eyeball", datetime_geq: "${iso(g.from)}", datetime_lt: "${iso(g.to)}"}) { count sum { visits edgeResponseBytes } dimensions { ${by} } } } } }`)
  const rows = new Map<number, any>((v.zones?.[0]?.httpRequestsAdaptiveGroups ?? []).map((r: any) => [Date.parse(r.dimensions[by]) / 1000, r]))
  return g.times.map((t) => { const r = rows.get(t); return [t, r?.count ?? 0, r?.sum.visits ?? 0, r?.sum.edgeResponseBytes ?? 0] })
}

/** Deploys of one Worker, newest first. */
export async function deploys(reg: Registry, script: string): Promise<number[]> {
  if (demoMode(reg.env)) return [reg.now() - 5 * HOUR, reg.now() - 3 * 24 * HOUR]
  const id = encodeURIComponent(reg.env.ORBIT_CF_ACCOUNT_ID ?? '')
  const res = await reg.upstreams.run('cf-api', () => reg.deps.fetch(`${API}/accounts/${id}/workers/scripts/${encodeURIComponent(script)}/deployments`, {
    redirect: 'manual', signal: AbortSignal.timeout(10_000), headers: { Authorization: `Bearer ${reg.env.ORBIT_CF_TOKEN}` },
  }))
  if (res.status !== 200) throw new Error(`cloudflare deployments: status ${res.status}`)
  const out = (await res.json()) as { result?: { deployments?: { created_on: string }[] } }
  return (out.result?.deployments ?? []).map((d) => Math.floor(Date.parse(d.created_on) / 1000)).filter(Boolean).slice(0, 20)
}

export type WorkerNow = Record<string, { requests: number; errors: number }>

/** The last quarter hour of the Workers behind apps, in one request, for the error alert. */
export async function workersNow(reg: Registry, scripts: string[]): Promise<WorkerNow> {
  if (!scripts.length) return {}
  if (demoMode(reg.env)) return Object.fromEntries(scripts.map((s) => [s, { requests: 400, errors: 0 }]))
  const a = await account(reg, `workersInvocationsAdaptive(limit: 1000, filter: {scriptName_in: ${JSON.stringify(scripts)}, datetime_geq: "${iso(reg.now() - 900)}", datetime_leq: "${iso(reg.now())}"}) { sum { requests errors } dimensions { scriptName } }`)
  return Object.fromEntries((a.workersInvocationsAdaptive ?? []).map((r: any) => [r.dimensions.scriptName, { requests: r.sum.requests, errors: r.sum.errors }]))
}
