// Search in the official MCP registry. Anyone can publish there, so an entry is only an
// address and somebody's own description of it: the owner decides, and every tool asks first.
import { type Access, catalogue, reachable } from './catalogue.ts'
import { demoMode } from './env.ts'
import { discover } from './mcp.ts'
import { inspect } from './oauth.ts'
import type { Read, Registry, Write } from './registry.ts'
import { body, HttpError, json } from './util.ts'

const SEARCH = 'https://registry.modelcontextprotocol.io/v0.1/servers'
const SHOWN = 30

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')

/** An address Orbit can use as it is: public, and without parts to fill in. */
const usable = (r: any) => {
  const url = r?.type === 'streamable-http' && !/[{}?#]/.test(String(r.url)) ? reachable(r.url) : null
  return url && !Object.keys(r.variables ?? {}).length ? url : null
}

export const registryReads: Read[] = [
  { path: /^registry$/, run: async (reg, _, query) => {
    const q = text(query.get('q'), 60)
    if (q.length < 2) throw new HttpError(400, 'invalid_input')
    let data: Record<string, unknown>
    try {
      const res = await reg.deps.fetch(`${SEARCH}?${new URLSearchParams({ search: q, version: 'latest', limit: '100' })}`, { redirect: 'manual', signal: AbortSignal.timeout(10_000), headers: { Accept: 'application/json' } })
      if (res.status !== 200) throw new Error()
      data = await body(res as unknown as Request, 2 * 1024 * 1024)
    } catch {
      throw new HttpError(502, 'no_answer')
    }
    const found = new Map<string, { id: string; name: string; about: string; url: string }>()
    const known = new Set(catalogue.map((a) => a.url))
    for (const entry of Array.isArray(data.servers) ? data.servers : []) {
      const s = entry?.server
      const id = text(s?.name, 200), url = Array.isArray(s?.remotes) ? s.remotes.map(usable).find(Boolean) : null
      if (id && url && !known.has(url) && !found.has(url)) found.set(url, { id, name: text(s.title, 60) || id.split('/').at(-1)!.slice(0, 60), about: text(s.description, 200), url })
    }
    return { servers: [...found.values()].slice(0, SHOWN), more: found.size > SHOWN || !!(data.metadata as any)?.nextCursor }
  } },
]

/** How a server wants to be used: a browser sign-in if it offers one, nothing if it is open, else a token. */
async function detect(reg: Registry, url: string): Promise<Access> {
  if (demoMode(reg.env)) return 'none'
  if (await inspect(reg, url).catch(() => null)) return 'oauth'
  return discover(url, null, reg.deps.fetch).then(() => 'none' as const, (e) => {
    if (e.message === 'unauthorized') return 'token' as const
    throw new HttpError(502, e.message === 'no_answer' ? 'no_answer' : 'not_mcp')
  })
}

export const registryWrites: Write[] = [
  { method: 'POST', path: /^detect$/, own: true, run: async (reg, _, req) => {
    const url = reachable((await body(req)).url)
    if (!url || /[?#]/.test(url)) throw new HttpError(400, 'forbidden_server')
    return json({ access: await detect(reg, url) })
  } },
]
