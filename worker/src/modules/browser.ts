// Browser: the cloud browser that agents drive, run by orbit-browser on one of the owner's computers. Like T3
// Code it is reached as an MCP server of the hub, so the credential and the rules there apply here too. Its
// owner_ tools change what agents may do: agents should have "ask" or "block" for them, and here the owner's
// click answers "ask".
import { record } from '../audit.ts'
import { callTool, type Definition, McpError } from '../mcp.ts'
import { refused } from '../oauth.ts'
import type { Item, Module, Registry, Source, Write } from '../registry.ts'
import { type Rule, ruleQuery } from '../rules.ts'
import { body, HttpError, json } from '../util.ts'
import { callLog, type Connection, credential, outlet, type ToolRow, verdict } from './tools.ts'

const TOOLS = { overview: 'owner_overview', save: 'owner_profile_save', remove: 'owner_profile_delete', open: 'session_open', close: 'session_close', live: 'owner_live_url', resume: 'owner_resume', stopAll: 'owner_stop_all',
  watchSave: 'owner_watch_save', watchSeen: 'owner_watch_seen', watchRemove: 'owner_watch_delete', check: 'watch_check', run: 'flow_run', flowRemove: 'owner_flow_delete' } as const
type Use = keyof typeof TOOLS
type Found = Connection & { tools: Partial<Record<Use, ToolRow>> }
/** Older data says nothing about what runs now. */
const FRESH = 300
const LEVELS = ['sandbox', 'signed-in', 'watch']

export type BrowserAccount = { id: string; label: string; item: string }
export type BrowserProfile = { id: string; name: string; level: string; route: string; domains: string[]; accounts: BrowserAccount[]; timezone: string; locale: string; extension: boolean }
export type BrowserSession = { id: string; profile: string; started: number; used: number; waiting: string }
export type BrowserEvent = { at: number; session: string; profile: string; tool: string; host: string; ok: boolean }
export type BrowserFlow = { id: string; name: string; profile: string; steps: string[] }
export type BrowserWatch = { id: string; profile: string; url: string; every: number; contains: string; checked: number; changed: number; unseen: boolean; added: string[]; removed: string[]; error: string }
type Overview = { flows: BrowserFlow[]; watches: BrowserWatch[]; profiles: BrowserProfile[]; sessions: BrowserSession[]; routes: string[]; max_sessions: number; accounts: boolean; activity: BrowserEvent[] }
type Part = { at: number; error: string } & Overview
type Payload = Record<string, Part>

/** Refusals of orbit-browser that have their own words in the browser. */
const REFUSALS = [['sessions are in use', 'browser_full'], ['unknown route', 'browser_route'], ['no such session', 'browser_gone'], ['the browser is in use', 'browser_busy'], ['at least one domain', 'browser_domains'], ['plain host names', 'browser_domains']] as const

const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '')
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const rows = (v: unknown, max = 100) => (Array.isArray(v) ? (v.filter((x) => x && typeof x === 'object').slice(0, max) as Record<string, unknown>[]) : [])
const words = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 100) : [])
const EMPTY: Overview = { flows: [], watches: [], profiles: [], sessions: [], routes: ['direct'], max_sessions: 0, accounts: false, activity: [] }

/** What orbit-browser says, cut to the shape and size the page shows. */
function overview(v: Record<string, unknown>): Overview {
  return {
    profiles: rows(v.profiles).map((p) => ({
      id: str(p.id, 40), name: str(p.name, 80), level: str(p.level, 20), route: str(p.route, 40), domains: words(p.domains),
      accounts: rows(p.accounts, 20).map((a) => ({ id: str(a.id, 40), label: str(a.label, 80), item: str(a.item, 100) })),
      timezone: str(p.timezone, 60), locale: str(p.locale, 10), extension: p.extension === true,
    })),
    sessions: rows(v.sessions, 20).map((s) => ({ id: str(s.id, 40), profile: str(s.profile, 40), started: num(s.started), used: num(s.used), waiting: str(s.waiting, 300) })),
    flows: rows(v.flows).map((f) => ({ id: str(f.id, 40), name: str(f.name, 80), profile: str(f.profile, 40), steps: words(f.steps).map((s) => s.slice(0, 200)) })),
    watches: rows(v.watches, 50).map((w) => ({
      id: str(w.id, 40), profile: str(w.profile, 40), url: str(w.url, 600), every: num(w.every_minutes), contains: str(w.contains, 100),
      checked: num(w.checked), changed: num(w.changed), unseen: w.unseen === true, added: words(w.added).slice(0, 10), removed: words(w.removed).slice(0, 10), error: str(w.error),
    })),
    routes: words(v.routes), max_sessions: num(v.max_sessions), accounts: v.accounts === true,
    activity: rows(v.activity, 50).map((e) => ({ at: num(e.at), session: str(e.session, 40), profile: str(e.profile, 40), tool: str(e.tool, 80), host: str(e.host), ok: e.ok === true })),
  }
}

/** Every connected server that is an orbit-browser. */
async function servers(reg: Registry): Promise<Found[]> {
  const [cs, ts, rs] = await reg.db.batch<any>([
    reg.db.prepare('SELECT * FROM connections WHERE id IN (SELECT connection FROM tools WHERE name = ? AND gone = 0) ORDER BY name').bind(TOOLS.overview),
    reg.db.prepare('SELECT * FROM tools WHERE gone = 0 AND name IN (SELECT value FROM json_each(?))').bind(JSON.stringify(Object.values(TOOLS))),
    ruleQuery(reg),
  ])
  return (cs.results as Connection[]).map((c) => ({
    ...c,
    tools: Object.fromEntries((Object.keys(TOOLS) as Use[]).flatMap((use) => {
      const t = (ts.results as ToolRow[]).find((x) => x.connection === c.id && x.name === TOOLS[use])
      return t && verdict({ ...t, url: c.url }, rs.results as Rule[]) !== 'block' ? [[use, t]] : []
    })),
  }))
}

async function server(reg: Registry, id: string) {
  // The hub's switch turns off every way to its servers, this one included.
  if (!(await reg.enabled('tools'))) throw new HttpError(409, 'browser_hub_off')
  const c = (await servers(reg)).find((x) => x.id === id)
  if (!c) throw new HttpError(404, 'not_found')
  if (!c.enabled) throw new HttpError(409, 'connection_off')
  return c
}

/** Runs one tool. `log` writes it in the hub's history; polling leaves that out. */
async function use(reg: Registry, c: Found, name: Use, args: Record<string, unknown>, token: string | null, log = true): Promise<Record<string, unknown>> {
  const t = c.tools[name]
  if (!t) throw new HttpError(409, 'browser_not_shared')
  const note = log ? callLog(reg, 'owner', c.id, t.name) : null
  let result: Record<string, unknown>
  try {
    result = await callTool({ url: c.url, token, place: c.place, protocol: c.protocol }, t.name, args, (JSON.parse(t.definition) as Definition).inputSchema, outlet(reg, c))
  } catch (e) {
    const code = e instanceof McpError ? e.message : 'failed'
    await note?.(code)
    if (e instanceof McpError && e.spent) await refused(reg, c)
    throw new HttpError(502, code === 'unauthorized' ? 'browser_sign_in' : code)
  }
  const text = (result.content as { text?: string }[] | undefined)?.[0]?.text ?? ''
  await note?.(result.isError ? 'tool_error' : 'ok', text.length)
  // orbit-browser answers its refusals in one English sentence, shown as it is.
  if (result.isError) throw new HttpError(409, REFUSALS.find(([words]) => text.includes(words))?.[1] ?? 'browser_refused')
  try {
    const v = JSON.parse(text)
    if (v && typeof v === 'object') return v
  } catch { /* reported below */ }
  throw new HttpError(502, 'browser_unclear')
}

const call = async (reg: Registry, id: string, name: Use, args: Record<string, unknown>) => {
  const c = await server(reg, id)
  return use(reg, c, name, args, await credential(reg, c))
}

const state: Source = {
  name: 'browser', interval: 60, cost: 6, staleAfter: 600, optional: true,
  due: async (reg) => !!(await reg.db.prepare('SELECT 1 FROM tools WHERE name = ? AND gone = 0 LIMIT 1').bind(TOOLS.overview).first()),
  fetch: async (reg) => {
    if (!(await reg.enabled('tools'))) throw new Error('browser_hub_off')
    const before = ((await reg.state(state)).payload ?? {}) as Payload
    const payload: Payload = {}
    const errors: string[] = []
    let read = 0
    for (const c of await servers(reg)) {
      if (!c.enabled) continue
      try {
        payload[c.id] = { ...overview(await use(reg, c, 'overview', {}, await credential(reg, c), false)), at: reg.now(), error: '' }
        read++
      } catch (e) {
        const error = e instanceof HttpError ? e.message : 'failed'
        errors.push(error)
        // What was known stays, with the time it was read.
        payload[c.id] = { ...(before[c.id] ?? { ...EMPTY, at: 0 }), error }
      }
    }
    if (errors.length && !read) throw new Error(errors[0])
    return { payload, at: reg.now() }
  },
}

const ID = '([a-z0-9][a-z0-9-]{0,39})'

/** The profile as typed. orbit-browser checks it again and has the last word. */
function profile(v: unknown) {
  const p = v as Record<string, unknown>
  if (!p || typeof p !== 'object' || !new RegExp(`^${ID}$`).test(str(p.id, 41)) || !str(p.name).trim() || !LEVELS.includes(p.level as string)) throw new HttpError(400, 'invalid_input')
  const out = overview({ profiles: [p] }).profiles[0]
  return { ...out, name: out.name.trim(), domains: out.domains.map((d) => d.trim().toLowerCase()), accounts: out.level === 'signed-in' ? out.accounts : [] }
}

/** The watch as typed. orbit-browser checks it again. */
function watch(v: unknown) {
  const w = v as Record<string, unknown>
  const slug = new RegExp(`^${ID}$`)
  if (!w || typeof w !== 'object' || !slug.test(str(w.id, 41)) || !slug.test(str(w.profile, 41)) || !/^https?:\/\/\S+$/.test(str(w.url, 600)) || !(num(w.every) >= 15 && num(w.every) <= 10080)) throw new HttpError(400, 'invalid_input')
  return { id: w.id as string, profile: w.profile as string, url: str(w.url, 600), every_minutes: Math.round(num(w.every)), contains: str(w.contains, 100) }
}

const writes: Write[] = [
  // A watch keeps opening a page with that profile's logins, so it asks for a recent passkey.
  { method: 'PUT', path: new RegExp(`^connections/${ID}/watches$`), lock: 'browser.watches', fresh: true, run: async (reg, [id], req) => {
    const w = watch((await body(req)).watch)
    await record(reg.db, reg.now(), 'owner', 'browser.watch_save', `${id}/${w.id}: ${w.profile}, ${new URL(w.url).hostname}, every ${w.every_minutes} min`)
    await call(reg, id, 'watchSave', { watch: w })
    return json({ ok: true })
  } },
  { method: 'DELETE', path: new RegExp(`^connections/${ID}/watches/${ID}$`), run: async (reg, [id, w]) => {
    await record(reg.db, reg.now(), 'owner', 'browser.watch_delete', `${id}/${w}`)
    await call(reg, id, 'watchRemove', { watch: w })
    return json({ ok: true })
  } },
  { method: 'POST', path: new RegExp(`^connections/${ID}/watches/${ID}/seen$`), run: async (reg, [id, w]) => {
    await call(reg, id, 'watchSeen', { watch: w })
    return json({ ok: true })
  } },
  { method: 'POST', path: new RegExp(`^connections/${ID}/watches/${ID}/check$`), run: async (reg, [id, w]) => {
    if (await reg.paused()) throw new HttpError(409, 'agents_paused')
    await call(reg, id, 'check', { watch: w })
    return json({ ok: true })
  } },
  // A flow clicks and types with the profile's logins, without anyone deciding each step.
  { method: 'POST', path: new RegExp(`^connections/${ID}/flows/${ID}/run$`), lock: 'browser.flow_run', fresh: true, run: async (reg, [id, f]) => {
    if (await reg.paused()) throw new HttpError(409, 'agents_paused')
    await record(reg.db, reg.now(), 'owner', 'browser.flow_run', `${id}/${f}`)
    const out = await call(reg, id, 'run', { flow: f })
    if (out.error) throw new HttpError(409, 'browser_flow_stopped')
    return json({ ok: true })
  } },
  { method: 'DELETE', path: new RegExp(`^connections/${ID}/flows/${ID}$`), lock: 'browser.flow_delete', fresh: true, run: async (reg, [id, f]) => {
    await record(reg.db, reg.now(), 'owner', 'browser.flow_delete', `${id}/${f}`)
    await call(reg, id, 'flowRemove', { flow: f })
    return json({ ok: true })
  } },
  // What an agent may reach and sign in to is decided here, so it asks for a recent passkey.
  { method: 'PUT', path: new RegExp(`^connections/${ID}/profiles$`), lock: 'browser.profiles', fresh: true, run: async (reg, [id], req) => {
    const p = profile((await body(req, 32 * 1024)).profile)
    await record(reg.db, reg.now(), 'owner', 'browser.profile', `${id}/${p.id}: ${p.level}, ${p.route}, ${p.domains.join(' ') || 'any site'}`)
    await call(reg, id, 'save', { profile: p })
    return json({ ok: true })
  } },
  { method: 'DELETE', path: new RegExp(`^connections/${ID}/profiles/${ID}$`), lock: 'browser.profiles', fresh: true, run: async (reg, [id, p]) => {
    await record(reg.db, reg.now(), 'owner', 'browser.profile_delete', `${id}/${p}`)
    await call(reg, id, 'remove', { profile: p })
    return json({ ok: true })
  } },
  { method: 'POST', path: new RegExp(`^connections/${ID}/profiles/${ID}/session$`), run: async (reg, [id, p]) => {
    if (await reg.paused()) throw new HttpError(409, 'agents_paused')
    await record(reg.db, reg.now(), 'owner', 'browser.open', `${id}/${p}`)
    return json({ ok: true, id: str((await call(reg, id, 'open', { profile: p })).session, 40) })
  } },
  // The live view can do anything the profile can, so its address needs a recent passkey.
  { method: 'POST', path: new RegExp(`^connections/${ID}/sessions/${ID}/live$`), lock: 'browser.live', fresh: true, own: true, run: async (reg, [id, s]) => {
    await record(reg.db, reg.now(), 'owner', 'browser.watch', `${id}/${s}`)
    const url = str((await call(reg, id, 'live', { session: s })).url, 600)
    if (!/^https?:\/\//.test(url)) throw new HttpError(502, 'browser_unclear')
    return json({ ok: true, url })
  } },
  { method: 'POST', path: new RegExp(`^connections/${ID}/sessions/${ID}/resume$`), run: async (reg, [id, s], req) => {
    const note = str((await body(req)).note, 300)
    await record(reg.db, reg.now(), 'owner', 'browser.resume', `${id}/${s}`)
    await call(reg, id, 'resume', { session: s, note })
    return json({ ok: true })
  } },
  // Stopping is the safe direction, so neither waits for a passkey.
  { method: 'DELETE', path: new RegExp(`^connections/${ID}/sessions/${ID}$`), run: async (reg, [id, s]) => {
    await record(reg.db, reg.now(), 'owner', 'browser.stop', `${id}/${s}`)
    await call(reg, id, 'close', { session: s })
    return json({ ok: true })
  } },
  { method: 'POST', path: new RegExp(`^connections/${ID}/stop$`), run: async (reg, [id]) => {
    await record(reg.db, reg.now(), 'owner', 'browser.stop_all', id)
    await call(reg, id, 'stopAll', {})
    return json({ ok: true })
  } },
]

const parts = async (reg: Registry) => {
  const { payload, ...source } = await reg.state(state)
  return { source, payload: (payload ?? {}) as Payload }
}

export const browser: Module = {
  id: 'browser',
  category: 'agents',
  sources: () => [state],
  read: async (reg) => {
    const [{ source, payload }, all, hub] = [await parts(reg), await servers(reg), await reg.enabled('tools')]
    return {
      hub, sources: [source],
      connections: all.map((c) => {
        const p = payload[c.id] ?? { ...EMPTY, at: 0, error: '' }
        return { id: c.id, name: c.name, enabled: !!c.enabled, can: { edit: !!c.tools.save && !!c.tools.remove, open: !!c.tools.open && !!c.tools.close, live: !!c.tools.live, watches: !!c.tools.watchSave && !!c.tools.watchRemove && !!c.tools.watchSeen, check: !!c.tools.check, run: !!c.tools.run, forget: !!c.tools.flowRemove }, ...p, error: p.error || source.error || '' }
      }),
    }
  },
  writes,
  settled: async (reg, key) => {
    const part = (await parts(reg)).payload[key.split(':')[1]]
    return !part || reg.now() - part.at > FRESH ? 'unknown' : 'ok'
  },
  // An agent that waits for the owner is the one thing here that should ring.
  alerts: true,
  attention: async (reg) => Object.entries((await parts(reg)).payload).flatMap(([id, part]): Item[] => (reg.now() - part.at > FRESH ? [] : [
    ...part.sessions.flatMap((s): Item[] => (
      s.waiting ? [{ key: `browser:${id}:${s.id}:waiting`, module: 'browser', severity: 'warn', code: 'browser_waiting', params: { name: part.profiles.find((p) => p.id === s.profile)?.name ?? s.profile }, detail: s.waiting }] : []
    )),
    // The time of the change is in the key, so the next change rings again. The page's words stay on the Browser page.
    ...(part.watches ?? []).flatMap((w): Item[] => (
      w.unseen ? [{ key: `browser:${id}:${w.id}:${w.changed}`, module: 'browser', severity: 'warn', code: 'browser_changed', params: { name: w.id } }] : []
    )),
  ])),
}
