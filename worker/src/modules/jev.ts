// What Orbit asked Jev, what it cost and how sure the answers were. TypeSafe has no API for
// usage or logs, so these are Orbit's own counts; their console is the bill.
import { demoMode, type Env } from '../env.ts'
import { API, askJev, callCap, hasKey, MODEL, parse, PRICE, sure, tokenCap, usedToday } from '../jev.ts'
import type { Item, Module, Registry, Source } from '../registry.ts'
import { CutOff } from '../upstreams.ts'
import { body, json } from '../util.ts'
import { addMonths, today } from './renewal.ts'
import { type Piece, sourceNode } from '../topology.ts'

const PAGE = 50

/** Once an hour: is the key accepted, is the pinned model still offered, and old rows go. */
const source: Source = {
  name: 'jev', interval: 3600, staleAfter: 3 * 3600, cost: 1,
  fetch: async (reg) => {
    await reg.db.batch([
      reg.db.prepare('DELETE FROM jev_calls WHERE at < ?').bind(reg.now() - 30 * 86400),
      reg.db.prepare('DELETE FROM jev_days WHERE day < ?').bind(addMonths(reg.now() * 1000, -13)),
    ])
    if (demoMode(reg.env)) return { payload: { models: [MODEL] }, at: reg.now() }
    let res: Response
    try {
      res = await reg.upstreams.run('typesafe', () => reg.deps.fetch(`${API}/v1/models`, { headers: { Authorization: `Bearer ${reg.env.ORBIT_JEV_KEY!.trim()}` }, redirect: 'manual', signal: AbortSignal.timeout(10_000) }))
    } catch (e) {
      if (e instanceof CutOff) throw e
      throw new Error('unreachable')
    }
    if (res.status !== 200) throw new Error(`status ${res.status}`)
    const out = (await res.json()) as { models?: { name?: unknown }[] }
    return { payload: { models: (out.models ?? []).map((m) => String(m.name)).slice(0, 30) }, at: reg.now() }
  },
}
const sources = (env: Env) => (demoMode(env) || hasKey(env) ? [source] : [])

type Day = { day: string; feature: string; calls: number; errors: number; tokens_in: number; low: number }

async function view(reg: Registry) {
  const since = today(reg.now() - 29 * 86400)
  const [days, ms] = await reg.db.batch<any>([
    reg.db.prepare('SELECT * FROM jev_days WHERE day >= ? ORDER BY day').bind(since),
    reg.db.prepare("SELECT ms FROM jev_calls WHERE at > ? AND outcome = 'ok' ORDER BY ms").bind(reg.now() - 86400),
  ])
  const times = (ms.results as { ms: number }[]).map((r) => r.ms)
  const state = sources(reg.env).length ? await reg.state(source) : null
  const { payload, ...meta } = state ?? { payload: undefined }
  return {
    configured: !!state,
    model: MODEL,
    models: (payload as { models: string[] } | undefined)?.models ?? [],
    price: PRICE,
    sure: await reg.setting(sure),
    caps: { calls: await reg.setting(callCap), tokens: await reg.setting(tokenCap) },
    today: await usedToday(reg),
    p95: times.length ? times[Math.min(times.length - 1, Math.floor(times.length * 0.95))] : null,
    days: days.results as Day[],
    sources: state ? [meta] : [],
  }
}

/** Newest first. `before` is the id to continue from. */
async function calls(reg: Registry, query: URLSearchParams) {
  const where: string[] = []
  const args: (string | number)[] = []
  const add = (sql: string, v: string | number) => { where.push(sql); args.push(v) }
  if (Number(query.get('before'))) add('id < ?', Number(query.get('before')))
  if (query.get('feature')) add('feature = ?', query.get('feature')!)
  if (query.get('outcome') === 'ok') where.push("outcome = 'ok'")
  if (query.get('outcome') === 'failed') where.push("outcome <> 'ok'")
  if (query.get('low') === '1') add('confidence_min * 100 < ?', await reg.setting(sure))
  const { results } = await reg.db.prepare(`SELECT * FROM jev_calls ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ${PAGE + 1}`).bind(...args).all<{ id: number; answers: string }>()
  return { calls: results.slice(0, PAGE).map((c) => ({ ...c, answers: JSON.parse(c.answers) })), more: results.length > PAGE }
}

async function attention(reg: Registry) {
  const out: Item[] = []
  if (!sources(reg.env).length) return out
  const used = await usedToday(reg)
  if (used.calls >= (await reg.setting(callCap)) || used.tokens >= (await reg.setting(tokenCap))) out.push({ key: 'jev:cap', module: 'jev', severity: 'warn', code: 'jev_cap', params: {} })
  const s = await reg.state(source)
  const models = (s.payload as { models: string[] } | undefined)?.models
  if (s.state === 'live' && models?.length && !models.includes(MODEL)) out.push({ key: 'jev:model', module: 'jev', severity: 'warn', code: 'jev_model', params: { model: MODEL } })
  return out
}

async function topologyPiece(reg: Registry): Promise<Piece> {
  if (!sources(reg.env).length) return {}
  return {
    nodes: [{ id: 'account:typesafe', kind: 'account', name: 'TypeSafe', href: '/jev', ...sourceNode(await reg.state(source)) }],
    edges: [{ from: 'module:jev', to: 'account:typesafe', kind: 'depends' }],
  }
}

export const jev: Module = {
  topology: topologyPiece,
  id: 'jev',
  category: 'agents',
  sources,
  read: view,
  reads: [{ path: /^calls$/, run: (reg, _, query) => calls(reg, query) }],
  writes: [
    // The playground. It costs money like any other call, and nothing typed there is kept.
    { method: 'POST', path: /^decide$/, own: true, run: async (reg, _, req) => {
      const b = await body(req, 16 * 1024)
      return json(await askJev(reg, { caller: 'owner', feature: 'playground', ...parse(b.state, b.questions) }))
    } },
  ],
  attention,
  settled: async () => 'ok',
  settings: [callCap, tokenCap, sure],
}
