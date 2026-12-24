// Runs the picked operations of an API as if it were an MCP server, so that rules, approvals,
// history and masking of the key are the same as everywhere else.
import { MAX_OPERATIONS, type Operation, type Param, readsOnly } from '../../web/src/operation.ts'
import { MODERN, PLACE } from './mcp.ts'
import type { Registry } from './registry.ts'
import { HttpError } from './util.ts'

const MAX_ANSWER = 200_000
const MAX_STORED = 600_000

const text = (v: unknown, max: number) => typeof v === 'string' && v.length <= max
const flat = (v: unknown) => !!v && typeof v === 'object' && !Array.isArray(v)

/** Checks what the browser sent. The owner chose it, but only this decides what can be called. */
export function checkOperations(v: unknown, base: string): Operation[] {
  const bad = new HttpError(400, 'invalid_input')
  if (!Array.isArray(v) || !v.length || v.length > MAX_OPERATIONS || JSON.stringify(v).length > MAX_STORED) throw bad
  const host = new URL(base).hostname
  const out = v.map((o): Operation => {
    if (!flat(o) || !/^[a-z0-9_]{1,64}$/.test(o.name) || !text(o.description, 1000) || !['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(o.method) || !flat(o.inputSchema)
      || !Array.isArray(o.params) || o.params.length > 60 || typeof o.body !== 'boolean') throw bad
    if (o.query !== undefined ? !text(o.query, 20_000) || o.path !== '' || o.method !== 'POST' : !/^\/[^?#\s\\]{0,500}$/.test(o.path) || /(^|\/)\.\.?(\/|$)/.test(o.path)) throw bad
    const params = o.params.map((p: any) => {
      if (!flat(p) || !text(p.name, 100) || !p.name || !['path', 'query', 'header'].includes(p.in) || (p.in === 'header' && !PLACE.test(`header:${p.name}`)) || /^authorization$/i.test(p.name)) throw bad
      return { name: p.name, in: p.in, required: !!p.required }
    })
    // Every gap in the path must have an input, or an agent would see a tool that never works.
    if ([...o.path.matchAll(/\{([^}]*)\}/g)].some(([, k]) => !params.some((p: Param) => p.in === 'path' && p.name === k))) throw bad
    // Google's own API can send mail, under names that do not say so.
    if (host === 'gmail.googleapis.com' && /send/i.test(`${o.name} ${o.path}`)) throw new HttpError(403, 'tool_forbidden')
    return { name: o.name, description: o.description, method: o.method, path: o.path, params, body: o.body, inputSchema: o.inputSchema, ...(o.query === undefined ? {} : { query: o.query }) }
  })
  if (new Set(out.map((o) => o.name)).size !== out.length) throw bad
  return out
}

const say = (v: string, isError = false) => ({ content: [{ type: 'text', text: v }], ...(isError ? { isError } : {}) })
const plain = (v: unknown) => (typeof v === 'object' ? JSON.stringify(v) : String(v))

function request(base: string, o: Operation, a: Record<string, unknown>): { url: string; headers: Record<string, string>; body?: string } | string {
  if (o.query !== undefined) return { url: base, headers: {}, body: JSON.stringify({ query: o.query, variables: a }) }
  const headers: Record<string, string> = {}
  const query = new URLSearchParams()
  let path = o.path
  for (const p of o.params) {
    const v = a[p.name]
    if (v === undefined || v === null) {
      if (p.required) return `\`${p.name}\` is required.`
      continue
    }
    if (p.in === 'path') {
      const part = plain(v)
      // These would lead to another path than the one that was approved.
      if (part === '' || part === '.' || part === '..') return `\`${p.name}\` can not be "${part}".`
      path = path.replaceAll(`{${p.name}}`, () => encodeURIComponent(part))
    } else if (p.in === 'query') for (const x of Array.isArray(v) ? v : [v]) query.append(p.name, plain(x))
    else {
      if (!/^[\x20-\x7e]{0,2000}$/.test(plain(v))) return `\`${p.name}\` has characters that a header can not hold.`
      headers[p.name] = plain(v)
    }
  }
  const sent = o.body && a.body !== undefined
  return { url: `${base.replace(/\/$/, '')}${path}${query.size ? `?${query}` : ''}`, headers, ...(sent ? { body: JSON.stringify(a.body) } : {}) }
}

/** Reads at most `max` characters and says whether there was more. */
async function read(res: Response, max: number) {
  const decoder = new TextDecoder()
  let out = ''
  for await (const c of res.body ?? []) {
    out += decoder.decode(c as Uint8Array, { stream: true })
    if (out.length > max) return { out: out.slice(0, max), more: true }
  }
  return { out, more: false }
}

async function run(reg: Registry, base: string, o: Operation, a: Record<string, unknown>, target: string, init: RequestInit) {
  const r = request(base, o, a)
  if (typeof r === 'string') return say(r, true)
  // The MCP client already placed the key: in a header, or in the address.
  const given = init.headers as Record<string, string>
  const key = Object.fromEntries(Object.entries(given).filter(([k]) => !/^(content-type|accept|mcp-.*)$/i.test(k)))
  const url = new URL(r.url)
  for (const [k, v] of new URL(target).searchParams) url.searchParams.set(k, v)
  const res = await reg.deps.fetch(url.href, { method: o.method, redirect: 'manual', signal: init.signal, headers: { ...r.headers, ...key, Accept: 'application/json, text/*;q=0.9', 'User-Agent': 'orbit', ...(r.body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: r.body })
  if (res.status === 401) return new Response(null, { status: 401 })
  if (res.status >= 300 && res.status < 400) return say(`The API answered HTTP ${res.status}, a redirect. Orbit does not follow it.`, true)
  const type = res.headers.get('Content-Type') ?? ''
  if (type && !/json|text|xml|javascript|graphql/.test(type)) {
    await res.body?.cancel()
    return say(`HTTP ${res.status} with ${type.split(';')[0]}, which is not text.`, !res.ok)
  }
  const { out, more } = await read(res, MAX_ANSWER)
  return say(`${res.ok ? '' : `HTTP ${res.status}\n`}${out || `HTTP ${res.status}, no content`}${more ? '\n[cut off here, ask for less]' : ''}`, !res.ok)
}

/** Stands in for `fetch` in the MCP client, for one API. */
export const apiFetch = (reg: Registry, id: string, base: string) => (async (target: unknown, init: RequestInit = {}) => {
  const rpc = JSON.parse(String(init.body ?? '{}')) as { id?: unknown; method?: string; params?: { name?: string; arguments?: Record<string, unknown> } }
  const row = await reg.db.prepare('SELECT operations FROM apis WHERE connection = ?').bind(id).first<{ operations: string }>()
  const operations = JSON.parse(row?.operations ?? '[]') as Operation[]
  let result: unknown
  if (rpc.method === 'tools/list') {
    result = { tools: operations.map((o) => ({ name: o.name, description: `${o.description}\n${o.query ?? `${o.method} ${o.path}`}`, inputSchema: o.inputSchema, annotations: { readOnlyHint: readsOnly(o) } })) }
  } else {
    const o = operations.find((x) => x.name === rpc.params?.name)
    const r = o ? await run(reg, base, o, rpc.params?.arguments ?? {}, String(target), init) : say('No such operation.', true)
    if (r instanceof Response) return r
    result = r
  }
  return Response.json({ jsonrpc: '2.0', id: rpc.id, result }, { headers: { 'MCP-Protocol-Version': MODERN } })
}) as typeof fetch

const MAX_SPEC = 6 * 1024 * 1024

/** Fetches an API description for the browser, which may only talk to Orbit. */
export async function fetchSpec(reg: Registry, url: string) {
  try {
    const res = await reg.deps.fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(15_000), headers: { Accept: 'application/json, application/yaml, text/*' } })
    if (res.status !== 200) throw new Error()
    const { out, more } = await read(res, MAX_SPEC)
    if (more) throw new HttpError(400, 'spec_too_large')
    return out
  } catch (e) {
    throw e instanceof HttpError ? e : new HttpError(502, 'no_answer')
  }
}
