// Orbit as an MCP server for its own agents. Apart from the kanban it only reads, and it answers
// through the same client, rules, approvals and history as every other server. Every answer says
// how old the data is, so that an agent does not present old numbers as current.
import { adminTools } from './admin-tools.ts'
import { title } from './alerts.ts'
import { askJev, callCap, parse, usedToday } from './jev.ts'
import { today } from './modules/renewal.ts'
import { find, pack, propose } from './modules/context.ts'
import { kinds } from '../../web/src/context.ts'
import type { GatewaySnapshot } from '../../web/src/gateway.ts'
import { MODERN } from './mcp.ts'
import type { apps } from './modules/apps.ts'
import type { Registry, State } from './registry.ts'
import { gatewayTools } from './gateway-tools.ts'
import { kanbanTools } from './kanban-tools.ts'
import { history, HOST } from './unit-usage.ts'
import { listSkills, readSkill, readSkillFile } from './skills.ts'
import { HttpError, SELF } from './util.ts'

export { SELF }
/** The tools that only a trusted agent may see and run. */
export const isAdmin = (name: string) => Object.hasOwn(adminTools, name)

/** `who` is the id of the agent that called. */
type Run = (reg: Registry, a: Record<string, unknown>, who: string) => Promise<unknown>
export type Tool = { module?: string; description: string; input?: Record<string, object>; required?: string[]; writes?: boolean; destroys?: boolean; admin?: boolean; run: Run }

const iso = (at: number | null | undefined) => (at ? new Date(at * 1000).toISOString() : null)
const sources = (all: Omit<State, 'payload'>[]) => all.map((s) => ({ source: s.source, state: s.state, last_success: iso(s.ok_at), ...(s.error ? { error: s.error } : {}) }))
const view = <T>(reg: Registry, id: string) => reg.module(id)!.read(reg) as Promise<T>
const NAMED = { name: { type: 'string', description: 'Only entries whose name contains this.' } }
const named = (a: Record<string, unknown>, name: string) => !a.name || name.toLowerCase().includes(String(a.name).toLowerCase())

type AppsView = Awaited<ReturnType<typeof apps.read>> & {
  monitors: { id: string; name: string; url: string; state: string; cause: string; detail: string; since: number; ms: number | null; uptime: { pct: number | null }; p95: number | null; inside: { name: string; state: string; restarts: number | null } | null }[]
  units: { name: string; state: string; active: string; restarts: number | null }[]; timers: { name: string; state: string; result: string; last: number | null; next: number | null }[]; sources: State[]
}
type NodeRow = { name: string; os: string; online: boolean | null; load_avg: string | null; mem_pct: number | null; disk_pct: number | null; temp_c?: number; fan_rpm?: number; mem_pressure?: string; reclaimable_bytes?: number; last_seen?: string; key_expiry?: string }

const tools: Record<string, Tool> = {
  ...kanbanTools,
  ...gatewayTools,
  ...adminTools,
  today: { module: 'today', description: 'What the owner has to do now, and the meetings of today with their join links.', run: async (reg) => {
    // Imported when used: these modules import this file themselves.
    const g = await (await import('./modules/today.ts')).glance(reg, 'en')
    return { items: g.items.map(({ key, kind, title, reasons, minutes, canDone }) => ({ key, kind, title, reasons, minutes, can_done: canDone })), total: g.total, meetings: g.events.map((e) => ({ title: e.title, from: iso(e.from), to: iso(e.to), where: e.where, join: e.join })), calendar: { state: g.calendar.state, last_success: iso(g.calendar.ok_at) } }
  } },
  today_mark: { module: 'today', writes: true, description: 'Mark an item of Today: done, later (3 hours), tomorrow, pin, unpin or undo.', input: { key: { type: 'string', description: 'The key that `today` returned.' }, action: { type: 'string', enum: ['done', 'later', 'tomorrow', 'pin', 'unpin', 'undo'] } }, required: ['key', 'action'], run: async (reg, a) => {
    await (await import('./modules/today.ts')).decide(reg, a)
    await reg.changed()
    return { ok: true }
  } },
  sync_status: { module: 'context', description: 'How many notes the vault hub has, how many Orbit can see, and how far each device is with syncing.', run: async (reg) => {
    const v = await (await import('./modules/vault-view.ts')).vaultReads[0].run(reg, [], new URLSearchParams()) as { available: boolean; sources: State[]; status: { total_notes?: number; head_seq?: number; conflicts?: number; devices?: unknown[]; folders?: unknown[] } | null; map: { notes: unknown[] } | null }
    return { available: v.available, notes_in_hub: v.status?.total_notes ?? null, notes_visible_to_orbit: v.map?.notes.length ?? null, head_seq: v.status?.head_seq ?? null, conflicts: v.status?.conflicts ?? null, devices: v.status?.devices ?? [], folders: v.status?.folders ?? [], sources: sources(v.sources) }
  } },
  overview: { description: 'What needs attention in the owner\'s systems now, and how fresh each data source is. Start here.', run: async (reg) => ({
    attention: (await reg.open()).map((i) => ({ module: i.module, severity: i.severity, title: title('en', i.code, JSON.stringify(i.params)), ...(i.detail ? { detail: i.detail } : {}) })),
    sources: (await reg.sourceList()).filter((s) => s.enabled).map((s) => ({ module: s.module, ...sources([s])[0] })),
  }) },
  apps: { module: 'apps', description: 'Websites and services of the owner: up, slow or down with the cause, response time, 30-day uptime, and services and timers on the VPS.', input: NAMED, run: async (reg, a) => {
    const v = await view<AppsView>(reg, 'apps')
    return {
      apps: v.monitors.filter((m) => named(a, m.name)).map((m) => ({ id: m.id, name: m.name, url: m.url, state: m.state, cause: m.cause, detail: m.detail, since: iso(m.since), response_ms: m.ms, p95_ms_7d: m.p95, uptime_pct: m.uptime.pct, service: m.inside && { name: m.inside.name, state: m.inside.state, restarts: m.inside.restarts } })),
      services: v.units.filter((u) => named(a, u.name)).map((u) => ({ name: u.name, state: u.state, active: u.active, restarts: u.restarts })),
      timers: v.timers.filter((t) => named(a, t.name)).map((t) => ({ name: t.name, state: t.state, result: t.result, last: iso(t.last), next: iso(t.next) })),
      sources: sources(v.sources),
    }
  } },
  incidents: { module: 'apps', description: 'Past outages and slow periods of one app or of all, newest first.', input: { app: { type: 'string', description: 'The id that `apps` returned.' }, limit: { type: 'integer', minimum: 1, maximum: 100, description: 'Default 20.' } }, run: async (reg, a) => ({
    incidents: (await reg.db.prepare('SELECT monitor AS app, state, cause, detail, opened_at, closed_at FROM incidents WHERE (?1 IS NULL OR monitor = ?1) ORDER BY opened_at DESC LIMIT ?2')
      .bind(a.app === undefined ? null : String(a.app), Number.isInteger(a.limit) ? Math.min(100, Math.max(1, a.limit as number)) : 20).all<{ opened_at: number; closed_at: number | null }>()).results
      .map(({ opened_at, closed_at, ...i }) => ({ ...i, opened: iso(opened_at), closed: iso(closed_at) })),
  }) },
  app_metrics: { module: 'apps', description: 'CPU (% of one core), memory (bytes), tasks, disk and network bytes per second and restarts of one app over time, and of the whole VPS. Each point is [time, cpu, memory, tasks, disk, in, out, restarts]; null means not measured.', input: { app: { type: 'string', description: 'The id that `apps` returned.' }, range: { type: 'string', enum: ['1h', '24h', '7d', '30d'], description: 'Default 24h.' } }, required: ['app'], run: async (reg, a) => {
    const m = await reg.db.prepare('SELECT id, unit FROM monitors WHERE id = ?').bind(String(a.app)).first<{ id: string; unit: string | null }>()
    if (!m) return null
    const range = ['1h', '24h', '7d', '30d'].includes(String(a.range)) ? String(a.range) : '24h'
    const s = (await view<AppsView>(reg, 'apps')).sources
    return { app: m.id, service: m.unit, range, points: m.unit ? await history(reg.db, reg.now(), m.unit, range) : null, vps: await history(reg.db, reg.now(), HOST, range), sources: sources(s) }
  } },
  devices: { module: 'devices', description: 'Computers and servers in the private network: online or not, load, memory, disk, temperature, fan speed, and when their key ends. Addresses are left out.', input: NAMED, run: async (reg, a) => {
    const v = await view<{ nodes: NodeRow[]; sources: State[] }>(reg, 'devices')
    return { devices: v.nodes.filter((n) => named(a, n.name)).map((n) => ({ name: n.name, os: n.os, online: n.online, load: n.load_avg, memory_pct: n.mem_pct, disk_pct: n.disk_pct, temp_c: n.temp_c, fan_rpm: n.fan_rpm, memory_pressure: n.mem_pressure, reclaimable_bytes: n.reclaimable_bytes, last_seen: n.last_seen ?? null, key_expiry: n.key_expiry ?? null })), sources: sources(v.sources) }
  } },
  cloudflare: { module: 'cloudflare', description: 'Zones, Workers with their last deploy, buckets, and each hostname with its HTTP status and certificate end.', run: async (reg) => {
    const v = await view<{ account: Record<string, unknown> | null; hosts: { name: string; status: number; cert_expires: number }[]; sources: State[] }>(reg, 'cloudflare')
    return { account: v.account, hosts: v.hosts.map((h) => ({ name: h.name, status: h.status, certificate_ends: iso(h.cert_expires) })), sources: sources(v.sources) }
  } },
  github: { module: 'github', description: 'Open pull requests, the last CI result per repository, and open dependency alerts.', run: async (reg) => {
    const v = await view<{ data: object | null; sources: State[] }>(reg, 'github')
    return { ...v.data, sources: sources(v.sources) }
  } },
  security_summary: { module: 'security', description: 'The security verdict (exposed, clear or unknown), how many findings are urgent, and which checks could not be made. Read only.', run: async (reg) => {
    const v = await view<{ verdict: string; counts: object; coverage: { check: string; target: string; fresh: boolean; error: string; ok_at: number }[] }>(reg, 'security')
    return { verdict: v.verdict, counts: v.counts, not_checked: v.coverage.filter((c) => !c.fresh).map((c) => ({ check: c.check, target: c.target, reason: c.error, last_success: iso(c.ok_at) })) }
  } },
  security_findings: { module: 'security', description: 'Open security findings, most urgent first: what, where, and the version that fixes it. Read only: nothing here can hide or close one.', input: NAMED, run: async (reg, a) => {
    const v = await view<{ findings: { tier: string; rule: string; kind: string; title: string; target: string; package: string; fix: string; advisory: string; cve: string; location: string; muted: unknown }[] }>(reg, 'security')
    // Where a secret sits is for the owner only.
    return { findings: v.findings.filter((f) => f.kind !== 'secret' && f.kind !== 'tripwire' && named(a, f.target)).slice(0, 50).map((f) => ({ tier: f.tier, rule: f.rule, kind: f.kind, title: f.title, target: f.target, package: f.package, fix: f.fix, advisory: f.advisory, cve: f.cve })) }
  } },
  renewals: { module: 'renewal', description: 'Subscriptions and domains with their next date and amount. The owner enters these by hand.', input: NAMED, run: async (reg, a) => {
    const v = await view<{ items: { name: string; due: string; cycle: string; amount: string; days: number }[] }>(reg, 'renewal')
    return { renewals: v.items.filter((r) => named(a, r.name)).map(({ name, due, cycle, amount, days }) => ({ name, due, days_left: days, cycle, amount })) }
  } },
  jev_decide: { module: 'jev', writes: true, description: 'Ask Jev, a decision model, about a text you give: a choice between options, a score on levels, or a yes/no probability (noul). Each call costs the owner money. Answers carry a calibrated confidence.', input: {
    state: { type: 'string', description: 'The text to judge, up to 8000 characters.' },
    questions: { type: 'object', description: 'Name to question: {"type":"choice","instructions":"...","criteria":{"option":"when it applies"}}, {"type":"score","instructions":"...","criteria":["lowest","highest"]} or {"type":"noul","instructions":"..."}. Up to 10.' },
  }, required: ['state', 'questions'], run: async (reg, a, who) => {
    // One agent may use up to half of the day, so that it can not leave the owner without any.
    const mine = await reg.db.prepare('SELECT COUNT(*) AS n FROM jev_calls WHERE caller = ? AND at >= ?').bind(`agent:${who}`, Date.parse(`${today(reg.now())}T00:00:00+07:00`) / 1000).first<{ n: number }>()
    if (mine!.n >= (await reg.setting(callCap)) / 2) throw new HttpError(429, 'jev_cap')
    return askJev(reg, { caller: `agent:${who}`, feature: 'mcp', ...parse(a.state, a.questions) })
  } },
  jev_usage: { module: 'jev', description: 'How many Jev calls and tokens were used today and the daily caps.', run: async (reg) => ({ today: await usedToday(reg), call_cap: await reg.setting(callCap) }) },
  gateway_models: { module: 'gateway', description: 'The model names of the owner\'s AI gateway, which providers each one tries, which of them are resting or low on credit, and the daily budgets. Read only. Use it to pick a model that can answer now.', run: async (reg) => {
    const v = await view<{ snapshot: GatewaySnapshot | null; source: State }>(reg, 'gateway')
    const s = v.snapshot, live = v.source.state === 'live'
    return {
      models: s?.combos.map((c) => ({ name: c.name, strategy: c.strategy, steps: c.steps.map((x) => {
        const p = s.providers.find((y) => y.name === x.provider)
        const resting = live ? s.cooling.find((y) => y.provider === x.provider && (!y.model || y.model === x.model) && y.until > reg.now()) : undefined
        return { ...x, state: !live ? 'unknown' : p?.disabled ? 'off' : resting ? resting.reason : 'ready' }
      }) })) ?? [],
      balances: live ? s?.balances ?? [] : [],
      budgets: s?.agent_keys.map((a) => ({ name: a.name, daily_budget_usd: a.daily_budget_usd, spent_today_usd: a.spent_today_usd, off: a.disabled })) ?? [],
      sources: sources([v.source]),
    }
  } },
  context_get: { module: 'context', description: 'Who the owner is, how to work with them, and their standing preferences. Call this once at the start of a session, with the project you work on if there is one.', input: { project: { type: 'string', description: 'Also return the memory of this project.' } }, run: (reg, a) => pack(reg, a.project) },
  memory_search: { module: 'context', description: 'Look up what was decided or learned before: preferences, decisions, facts and project notes.', input: { query: { type: 'string', description: 'Words to look for.' }, kind: { type: 'string', enum: [...kinds] }, project: { type: 'string' } }, required: ['query'], run: (reg, a) => find(reg, a.query, a.kind, a.project) },
  memory_propose: { module: 'context', writes: true, description: 'Suggest one thing worth remembering. The owner reads it and decides; nothing is written until then. One short sentence that still makes sense in a year. Never secrets, and nothing about office work.', input: {
    text: { type: 'string', description: 'One line, at most 500 characters.' },
    kind: { type: 'string', enum: [...kinds] },
    reason: { type: 'string', description: 'Why it is worth remembering, one line.' },
    project: { type: 'string', description: 'Needed when kind is "project".' },
    replaces: { type: 'string', description: 'The id of a memory of the same kind that is no longer true.' },
  }, required: ['text', 'kind', 'reason'], run: (reg, a, who) => propose(reg, who, a) },
  list_skills: { description: 'Instructions the owner wrote for agents. Look here before a task that may have its own way of working.', run: async (reg) => ({ skills: (await listSkills(reg)).map(({ name, description, updated_at }) => ({ name, description, updated: iso(updated_at) })) }) },
  read_skill: { description: 'The full instructions of one skill.', input: { name: { type: 'string', description: 'The name that `list_skills` returned.' } }, required: ['name'], run: async (reg, a) => {
    const s = await readSkill(reg, a.name)
    return s ? s.body : null
  } },
  read_skill_file: { description: 'Another file of a skill, such as a reference or a script. `read_skill` lists them. A path that ends with a slash lists that folder.', input: { name: { type: 'string', description: 'The name of the skill.' }, path: { type: 'string', description: 'The path that `read_skill` listed.' }, from: { type: 'integer', description: 'Where to go on in a long file.' } }, required: ['name', 'path'], run: (reg, a) => readSkillFile(reg, a.name, a.path, a.from) },
}

const listed = Object.entries(tools).map(([name, t]) => ({ name, description: t.description, inputSchema: { type: 'object', properties: t.input ?? {}, ...(t.required ? { required: t.required } : {}) }, annotations: { readOnlyHint: !t.writes, ...(t.writes ? { destructiveHint: !!t.destroys } : {}), openWorldHint: false } }))

async function run(reg: Registry, name: string, a: Record<string, unknown>, who: string) {
  const say = (v: unknown, isError = false) => ({ content: [{ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v) }], ...(isError ? { isError } : {}) })
  const t = Object.hasOwn(tools, name) ? tools[name] : undefined
  if (!t) return say('No such tool.', true)
  if (t.module && !(await reg.enabled(t.module))) return say(`The owner switched off the module "${t.module}".`, true)
  // The hub hides these already. This holds for every other way in, such as a saved view.
  if (t.admin && !(await reg.db.prepare('SELECT 1 FROM agents WHERE id = ? AND trusted = 1').bind(who).first())) return say('Only a trusted agent may use this.', true)
  let v: unknown
  try {
    v = await t.run(reg, a, who)
  } catch (e) {
    if (e instanceof HttpError) return say(`Not done: ${e.message}.`, true)
    throw e
  }
  if (v === null) return say('Nothing has that name.', true)
  return say(typeof v === 'string' ? v : { now: iso(reg.now()), ...(v as object) })
}

/** Stands in for `fetch` in the MCP client, for the address above. */
export const selfFetch = (reg: Registry, who = '') => (async (_: unknown, init?: RequestInit) => {
  const rpc = JSON.parse(String(init?.body ?? '{}')) as { id?: unknown; method?: string; params?: { name?: string; arguments?: Record<string, unknown> } }
  const result = rpc.method === 'tools/list' ? { tools: listed } : await run(reg, String(rpc.params?.name), rpc.params?.arguments ?? {}, who)
  return Response.json({ jsonrpc: '2.0', id: rpc.id, result }, { headers: { 'MCP-Protocol-Version': MODERN } })
}) as typeof fetch
