// Repositories, open pull requests, Dependabot alerts and the latest workflow run, with a
// read-only fine-grained token.
import { demoMode, type Env } from '../env.ts'
import type { Item, Module, Registry, State } from '../registry.ts'
import { getJSON, StatusError } from './fetch.ts'

const API = 'https://api.github.com'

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
  return [{ name: 'github', interval: 600, staleAfter: 1800, fetch: async (reg: Registry) => ({ payload: fake ? demo : await load(reg), at: reg.now() }) }]
}

async function view(reg: Registry) {
  let data: Data | null = null
  const states: State[] = []
  for (const s of sources(reg.env)) {
    const { payload, ...meta } = await reg.state(s)
    states.push(meta)
    if (meta.state === 'live') data = payload as Data
  }
  return { data, sources: states }
}

async function attention(reg: Registry) {
  const v = await view(reg)
  const out: Item[] = []
  const add = (key: string, title: string, detail: string) => out.push({ key: `github:${key}`, module: 'github', severity: 'warn', title, detail })
  for (const s of v.sources) {
    if (s.state === 'stale' || (s.state === 'never' && s.error)) add('source', 'Sumber github tidak memberi data baru', s.error ?? '')
  }
  for (const r of v.data?.repos ?? []) {
    if (r.alerts) add(`alerts:${r.name}`, `${r.alerts} temuan tinggi di ${r.name}`, 'Dependabot')
    if (r.ci === 'failure') add(`ci:${r.name}`, `CI gagal di ${r.name}`, 'Run terakhir di branch utama')
  }
  return out
}

export const github: Module = {
  id: 'github',
  sources,
  read: view,
  attention,
  samples: async (reg): Promise<Record<string, number>> => {
    const known = (await view(reg)).data?.repos.filter((r) => r.alerts !== null) ?? []
    return known.length ? { 'github.alerts': known.reduce((n, r) => n + r.alerts!, 0) } : {}
  },
}
