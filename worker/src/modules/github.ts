// Repositories, open pull requests, Dependabot alerts and the latest workflow run, with a
// read-only fine-grained token.
import { demoMode, type Env } from '../env.ts'
import type { Item, Module, Registry, Settled, State } from '../registry.ts'
import { names } from '../settings.ts'
import { getJSON, StatusError } from './fetch.ts'
import { type Piece, sourceNode } from '../topology.ts'

const API = 'https://api.github.com'

/** These stay on the GitHub page, but never ask for attention. */
const ignore = names('modules.github.ignore', 50)

export type Data = {
  prs: { repo: string; title: string; url: string }[]
  // null when GitHub would not say (no permission or disabled).
  repos: { name: string; url: string; alerts: number | null; ci: string | null }[]
}

const get = <T>(reg: Registry, path: string) =>
  getJSON<T>(reg, API + path, reg.env.ORBIT_GITHUB_TOKEN!, { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'orbit' })

/** Undefined when a detail is simply not available for this repository. */
async function optional<T>(p: Promise<T>, what: string): Promise<T | undefined> {
  try {
    return await p
  } catch (e) {
    if (e instanceof StatusError && (e.status === 403 || e.status === 404)) return undefined
    throw new Error(`github ${what}: ${(e as Error).message}`)
  }
}

const required = async <T>(p: Promise<T>, what: string) => p.catch((e: Error) => { throw new Error(`github ${what}: ${e.message}`) })

async function load(reg: Registry): Promise<Data> {
  const data: Data = { prs: [], repos: [] }
  const user = await required(get<{ login: string }>(reg, '/user'), '/user')
  const q = encodeURIComponent(`is:pr is:open archived:false user:${user.login}`)
  const search = await required(get<{ items: { title: string; html_url: string; repository_url: string }[] }>(reg, `/search/issues?per_page=50&q=${q}`), 'search')
  data.prs = search.items.map((i) => ({ repo: i.repository_url.slice(`${API}/repos/`.length), title: i.title, url: i.html_url }))
  // The 15 most recently pushed repositories keep well under rate and subrequest limits.
  const repos = await required(get<{ full_name: string; html_url: string; default_branch: string; archived: boolean }[]>(reg, '/user/repos?affiliation=owner&sort=pushed&per_page=15'), 'repos')
  for (const r of repos) {
    if (r.archived) continue
    const alerts = await optional(get<unknown[]>(reg, `/repos/${r.full_name}/dependabot/alerts?state=open&severity=high,critical&per_page=100`), `alerts ${r.full_name}`)
    const runs = await optional(get<{ workflow_runs: { conclusion: string }[] }>(reg, `/repos/${r.full_name}/actions/runs?status=completed&per_page=1&branch=${encodeURIComponent(r.default_branch)}`), `runs ${r.full_name}`)
    data.repos.push({ name: r.full_name, url: r.html_url, alerts: alerts ? alerts.length : null, ci: runs?.workflow_runs[0]?.conclusion ?? null })
  }
  return data
}

const demo: Data = {
  prs: [{ repo: 'demo/board', title: 'Add filters', url: 'https://github.com' }],
  repos: [{ name: 'demo/board', url: 'https://github.com', alerts: 2, ci: 'success' }, { name: 'demo/site', url: 'https://github.com', alerts: 0, ci: 'failure' }],
}

function sources(env: Env) {
  const fake = demoMode(env)
  if (!fake && !env.ORBIT_GITHUB_TOKEN) return []
  return [{ name: 'github', interval: 600, cost: 33, staleAfter: 1800, fetch: async (reg: Registry) => ({ payload: fake ? demo : await load(reg), at: reg.now() }) }]
}

async function view(reg: Registry) {
  let data: Data | null = null
  const states: State[] = []
  for (const s of sources(reg.env)) {
    const { payload, ...meta } = await reg.state(s)
    states.push(meta)
    if (meta.state === 'live') data = payload as Data
  }
  return { data, sources: states, ignored: await reg.setting(ignore), actions: await actions(reg) }
}

/** This month's Actions minutes, which the usage source reads from GitHub's billing report. */
async function actions(reg: Registry) {
  const month = new Date(reg.now() * 1000).toISOString().slice(0, 7)
  const sum = await reg.db.prepare(`SELECT SUM(json_extract(data, '$."github.actionsMinutes"')) AS n FROM usage_days WHERE day >= ?`).bind(`${month}-01`).first<{ n: number | null }>()
  const last = await reg.db.prepare("SELECT payload, tried_at FROM source_state WHERE source = 'usage'").first<{ payload: string | null; tried_at: number }>()
  const error = (JSON.parse(last?.payload ?? 'null') as { errors?: Record<string, string> } | null)?.errors?.github ?? ''
  return { minutes: sum?.n ?? null, error, tried_at: last?.tried_at ?? 0 }
}

async function attention(reg: Registry) {
  const v = await view(reg)
  const out: Item[] = []
  const add = (key: string, code: string, params: Item['params'], detail?: string) => out.push({ key: `github:${key}`, module: 'github', severity: 'warn', code, params, detail })
  for (const s of v.sources) {
    if (s.state === 'stale' || (s.state === 'never' && s.error)) add('source', 'source_failed', { source: s.source }, s.error)
  }
  for (const r of v.data?.repos ?? []) {
    if (v.ignored.includes(r.name)) continue
    if (r.alerts) add(`alerts:${r.name}`, 'alerts', { count: r.alerts, repo: r.name })
    if (r.ci === 'failure') add(`ci:${r.name}`, 'ci_failed', { repo: r.name })
  }
  return out
}

/** For alerts. A repository can also drop out of the 15 that are read. */
async function settled(reg: Registry, key: string): Promise<Settled> {
  const v = await view(reg)
  if (!v.data) return 'unknown'
  const [, kind, name] = /^github:(source|alerts|ci):?(.*)$/.exec(key) ?? []
  if (kind === 'source') return 'ok'
  const r = v.data.repos.find((x) => x.name === name)
  if (!r || v.ignored.includes(name)) return 'gone'
  return (kind === 'ci' ? r.ci === 'success' : r.alerts === 0) ? 'ok' : 'unknown'
}

async function topologyPiece(reg: Registry): Promise<Piece> {
  const source = sources(reg.env).find((s) => s.name === 'github')
  if (!source) return {}
  return {
    nodes: [{ id: 'account:github', kind: 'account', name: 'GitHub', href: '/github', ...sourceNode(await reg.state(source)) }],
    edges: [{ from: 'module:github', to: 'account:github', kind: 'depends' }],
  }
}

export const github: Module = {
  topology: topologyPiece,
  id: 'github',
  sources,
  read: view,
  attention,
  settled,
  settings: [ignore],
  samples: async (reg): Promise<Record<string, number>> => {
    const v = await view(reg)
    const known = v.data?.repos.filter((r) => r.alerts !== null && !v.ignored.includes(r.name)) ?? []
    return known.length ? { 'github.alerts': known.reduce((n, r) => n + r.alerts!, 0) } : {}
  },
}
