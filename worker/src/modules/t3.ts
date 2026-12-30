// T3 Code: the coding threads on the owner's computers. It is reached as an MCP server of the
// hub, so the credential, the computer's own tool list and the rules there apply here too.
// Orbit only sees projects the owner picked. Starting and messaging a thread runs an agent on
// that computer, so both ask for the passkey.
import { record } from '../audit.ts'
import { callTool, type Definition, McpError } from '../mcp.ts'
import { refused } from '../oauth.ts'
import type { Item, Module, Read, Registry, Source, Write } from '../registry.ts'
import { type Rule, ruleQuery } from '../rules.ts'
import { body, HttpError, json } from '../util.ts'
import { callLog, type Connection, credential, outlet, type ToolRow, verdict } from './tools.ts'

const MAX_PROJECTS = 8
const MAX_THREADS = 50
const MAX_MESSAGE = 20_000
/** The last timeline entries that a thread shows. Not all of them are messages. */
const TAIL = 60
const DAY = 86400
/** Milliseconds T3 Code gets to look up the Git addresses of projects. */
const LOOKUP = 700
/** Older data says nothing about what a thread waits for now. */
const FRESH = 900
/** Full access is left out on purpose: that stays a decision made in T3 Code itself. */
const MODES = ['approval-required', 'auto-accept-edits', 'auto']
const TOOLS = { list: 't3_thread_list', projects: 't3_project_list', read: 't3_thread_read', models: 'orchestrator_capabilities', start: 't3_thread_launch', send: 't3_thread_send', stop: 't3_thread_interrupt' } as const
type Use = keyof typeof TOOLS
/** Refusals of T3 Code that have their own words in the browser. */
const REASONS = new Set(['invalid_request', 'capability_denied', 'runtime_mode_escalation_denied', 'thread_not_found', 'thread_not_sendable', 'provider_unavailable', 'model_unavailable', 'project_not_found'])

type Project = { connection: string; id: string; title: string }
export type Thread = { id: string; project: string; title: string; status: string; model: string; mode: string; items: number; pr: string | null; updated: string }
/** `at` is when these threads were read. `error` means the last try failed and they are old. */
type Part = { at: number; error: string; threads: Thread[] }
type Payload = Record<string, Part>
type Found = Connection & { tools: Partial<Record<Use, ToolRow>> }

const str = (v: unknown, max = 300) => (typeof v === 'string' ? v.slice(0, max) : '')
const rows = (v: unknown) => (Array.isArray(v) ? (v.filter((x) => x && typeof x === 'object') as Record<string, any>[]) : [])

/** Every connected server that offers the threads of T3 Code, with the tools Orbit may use there. */
async function servers(reg: Registry): Promise<Found[]> {
  const [cs, ts, rs] = await reg.db.batch<any>([
    reg.db.prepare('SELECT * FROM connections WHERE id IN (SELECT connection FROM tools WHERE name = ? AND gone = 0) ORDER BY name').bind(TOOLS.list),
    reg.db.prepare('SELECT * FROM tools WHERE gone = 0 AND name IN (SELECT value FROM json_each(?))').bind(JSON.stringify(Object.values(TOOLS))),
    ruleQuery(reg),
  ])
  return (cs.results as Connection[]).map((c) => ({
    ...c,
    tools: Object.fromEntries((Object.keys(TOOLS) as Use[]).flatMap((use) => {
      const t = (ts.results as ToolRow[]).find((x) => x.connection === c.id && x.name === TOOLS[use])
      // The owner acts here, so "ask" is answered by the click. A block still counts.
      return t && verdict({ ...t, url: c.url }, rs.results as Rule[]) !== 'block' ? [[use, t]] : []
    })),
  }))
}

async function server(reg: Registry, id: string) {
  // The hub's switch turns off every way to its servers, this one included.
  if (!(await reg.enabled('tools'))) throw new HttpError(409, 't3_hub_off')
  const c = (await servers(reg)).find((x) => x.id === id)
  if (!c) throw new HttpError(404, 'not_found')
  if (!c.enabled) throw new HttpError(409, 'connection_off')
  return c
}

/** Runs one tool. `log` writes it in the hub's history; polling leaves that out. */
async function use(reg: Registry, c: Found, name: Use, args: Record<string, unknown>, token: string | null, log = true): Promise<Record<string, any>> {
  const t = c.tools[name]
  if (!t) throw new HttpError(409, 't3_not_shared')
  const note = log ? callLog(reg, 'owner', c.id, t.name) : null
  let result: Record<string, unknown>
  try {
    result = await callTool({ url: c.url, token, place: c.place, protocol: c.protocol }, t.name, args, (JSON.parse(t.definition) as Definition).inputSchema, outlet(reg, c))
  } catch (e) {
    const code = e instanceof McpError ? e.message : 'failed'
    await note?.(code)
    if (e instanceof McpError && e.spent) await refused(reg, c)
    throw new HttpError(502, code === 'unauthorized' ? 't3_sign_in' : code)
  }
  const text = (result.content as { text?: string }[] | undefined)?.[0]?.text
  await note?.(result.isError ? 'tool_error' : 'ok', text?.length ?? 0)
  let v = result.structuredContent as Record<string, unknown> | undefined
  if (!v) try { v = JSON.parse(text ?? '') } catch { /* reported below */ }
  if (result.isError) throw new HttpError(409, REASONS.has(v?.code as string) ? `t3_${v!.code}` : 't3_refused')
  if (!v || typeof v !== 'object') throw new HttpError(502, 't3_unclear')
  return v
}

const picked = async (reg: Registry) => (await reg.db.prepare('SELECT p.* FROM t3_projects p JOIN connections c ON c.id = p.connection ORDER BY p.title').all<Project>()).results

function thread(v: Record<string, any>, project: string): Thread {
  const pr = str(v.linkedPullRequest?.url)
  return {
    id: str(v.threadId), project, title: str(v.title), status: str(v.status, 40), model: str(v.model, 100), mode: str(v.runtimeMode, 40),
    items: Number.isInteger(v.itemCount) ? v.itemCount : 0, pr: pr.startsWith('https://') ? pr : null, updated: str(v.updatedAt, 40),
  }
}

const threads: Source = {
  name: 't3', interval: 120, cost: 15, staleAfter: 900, optional: true,
  // An open item keeps it going too, so that one closes after its server was taken out.
  due: async (reg) => !!(await reg.db.prepare(`SELECT 1 FROM connections c JOIN t3_projects p ON p.connection = c.id WHERE c.enabled = 1 AND NOT EXISTS (SELECT 1 FROM modules WHERE id = 'tools' AND enabled = 0)
    UNION ALL SELECT 1 FROM attention WHERE module = 't3' AND resolved_at IS NULL LIMIT 1`).first()),
  fetch: async (reg) => {
    if (!(await reg.enabled('tools'))) throw new Error('t3_hub_off')
    const before = ((await reg.state(threads)).payload ?? {}) as Payload
    const [all, chosen] = [await servers(reg), await picked(reg)]
    const payload: Payload = {}
    const errors: string[] = []
    let read = 0
    for (const c of all) {
      const mine = chosen.filter((p) => p.connection === c.id)
      if (!c.enabled || !mine.length) continue
      try {
        const token = await credential(reg, c)
        const found: Thread[] = []
        for (const p of mine) {
          const v = await use(reg, c, 'list', { projectId: p.id, settled: false, limit: MAX_THREADS }, token, false)
          found.push(...rows(v.threads).filter((t) => t.relationshipToParent !== 'subagent').map((t) => thread(t, p.id)))
        }
        payload[c.id] = { at: reg.now(), error: '', threads: found }
        read++
      } catch (e) {
        const error = e instanceof HttpError ? e.message : 'failed'
        errors.push(error)
        // What was known stays, with the time it was read. Projects that were taken out go at once.
        const old = before[c.id]
        payload[c.id] = { at: old?.at ?? 0, error, threads: (old?.threads ?? []).filter((t) => mine.some((p) => p.id === t.project)) }
      }
    }
    if (errors.length && !read) throw new Error(errors[0])
    return { payload, at: reg.now() }
  },
}

/** What Orbit knows, without anything of a project or server that was taken out since. */
async function known(reg: Registry) {
  const { payload, ...source } = await reg.state(threads)
  const chosen = await picked(reg)
  const parts = (payload ?? {}) as Payload
  return {
    source, chosen,
    part: (id: string): Part => {
      const p = parts[id] ?? { at: 0, error: '', threads: [] }
      // When every server failed, the source keeps the reason and the old data.
      return { ...p, error: p.error || source.error || '', threads: p.threads.filter((t) => chosen.some((x) => x.connection === id && x.id === t.project)) }
    },
  }
}

const OFFICE = /fast-?8/i
/** Office work stays out of Orbit, so such a project can not be picked. */
const office = (p: Record<string, any>) => OFFICE.test([p.title, p.workspaceRoot, p.repositoryIdentity?.canonicalKey, p.repositoryIdentity?.locator?.remoteUrl].join(' '))

async function projects(reg: Registry, c: Found, token: string | null) {
  const ask = async () => rows((await use(reg, c, 'projects', { limit: 100 }, token)).projects).filter((p) => !p.deletedAt && str(p.id))
  let all = await ask()
  // T3 Code forgets Git addresses after a minute and leaves them out of its next answer while it
  // looks them up again. So one answer without an address does not prove that there is none.
  if (all.some((p) => !p.repositoryIdentity)) {
    const first = all
    await new Promise((r) => setTimeout(r, LOOKUP))
    all = (await ask()).map((p) => ({ ...p, repositoryIdentity: p.repositoryIdentity ?? first.find((x) => x.id === p.id)?.repositoryIdentity }))
  }
  const own = all.filter((p) => !office(p))
  return { hidden: all.length - own.length, projects: own.map((p) => ({ id: str(p.id), title: str(p.title, 100), git: !!p.repositoryIdentity })) }
}

const ID = '([a-z0-9][a-z0-9-]{0,39})'
const THREAD = '([\\w:.%-]{1,300})'

/** Reads a thread and refuses one that belongs to a project Orbit may not see. By default only its head, as a check. */
async function readThread(reg: Registry, c: Found, token: string | null, raw: string, args: Record<string, unknown> = { limit: 1, maxCharsPerItem: 1 }, log = false) {
  let id: string
  try { id = decodeURIComponent(raw) } catch { throw new HttpError(400, 'bad_request') }
  const v = await use(reg, c, 'read', { threadId: id, view: 'messages', runLimit: 1, ...args }, token, log)
  const t = v.thread ?? {}
  if (t.threadId !== id || !(await picked(reg)).some((p) => p.connection === c.id && p.id === t.projectId)) throw new HttpError(404, 'not_found')
  return { id, v, thread: thread(t, t.projectId) }
}

const reads: Read[] = [
  // Asked live and not stored: the names of projects that were not picked stay on the computer.
  { path: new RegExp(`^connections/${ID}/options$`), run: async (reg, [id]) => {
    const c = await server(reg, id)
    const token = await credential(reg, c)
    // The list of models is a convenience, so a computer that keeps it back is fine.
    const [p, m] = [await projects(reg, c, token), c.tools.models ? await use(reg, c, 'models', {}, token).catch(() => null) : null]
    return { ...p, models: rows(m?.providers).flatMap((x) => rows(x.models).map((y) => ({ provider: str(x.providerInstanceId), model: str(y.id), label: `${str(x.displayName, 60)}: ${str(y.label, 60)}` }))).slice(0, 100) }
  } },
  { path: new RegExp(`^connections/${ID}/threads/${THREAD}$`), run: async (reg, [id, raw]) => {
    const c = await server(reg, id)
    const token = await credential(reg, c)
    const first = await readThread(reg, c, token, raw)
    const from = first.thread.items - TAIL
    const { v, thread } = await readThread(reg, c, token, raw, { limit: TAIL, maxCharsPerItem: 4000, ...(from > 0 ? { afterPosition: from } : {}) }, true)
    return {
      thread, earlier: from > 0,
      messages: rows(v.items).map((i) => ({ id: str(i.itemId), from: i.type === 'user_message' ? 'you' : 'agent', text: str(i.text, 4000), cut: i.textTruncated === true, at: str(i.updatedAt, 40) })).filter((i) => i.text),
    }
  } },
]

/** Made in the browser once per click, so that a repeated request does not run twice where T3 Code can tell. */
function requestId(v: unknown) {
  if (typeof v !== 'string' || !/^[\w-]{8,64}$/.test(v)) throw new HttpError(400, 'bad_request')
  return v
}
function message(v: unknown) {
  const text = typeof v === 'string' ? v.trim() : ''
  if (!text || text.length > MAX_MESSAGE) throw new HttpError(400, 't3_message_length')
  return text
}

const writes: Write[] = [
  { method: 'PUT', path: new RegExp(`^connections/${ID}/projects$`), lock: 't3.projects', fresh: true, run: async (reg, [id], req) => {
    const want = (await body(req)).projects
    if (!Array.isArray(want) || !want.every((x) => typeof x === 'string') || new Set(want).size !== want.length) throw new HttpError(400, 'invalid_input')
    // Taking everything out must work while the computer sleeps.
    const all = want.length ? await server(reg, id).then(async (c) => (await projects(reg, c, await credential(reg, c))).projects) : []
    const next = want.map((x) => all.find((p) => p.id === x))
    if (next.includes(undefined)) throw new HttpError(409, 't3_project_not_found')
    if ((await picked(reg)).filter((p) => p.connection !== id).length + next.length > MAX_PROJECTS) throw new HttpError(409, 't3_too_many_projects')
    await record(reg.db, reg.now(), 'owner', 't3.projects', `${id}: ${next.map((p) => p!.title).join(', ') || 'none'}`)
    await reg.db.batch([
      reg.db.prepare('DELETE FROM t3_projects WHERE connection = ?').bind(id),
      ...next.map((p) => reg.db.prepare('INSERT INTO t3_projects VALUES (?,?,?)').bind(id, p!.id, p!.title)),
    ])
    return json({ ok: true })
  } },
  { method: 'POST', path: new RegExp(`^connections/${ID}/threads$`), lock: 't3.send', fresh: true, run: async (reg, [id], req) => {
    const b = await body(req, 128 * 1024)
    const text = message(b.message), clientRequestId = requestId(b.request)
    if (await reg.paused()) throw new HttpError(409, 'agents_paused')
    const branch = typeof b.branch === 'string' ? b.branch.trim() : ''
    const model = b.model as { provider?: unknown; model?: unknown } | null
    if (!MODES.includes(b.mode as string) || (branch && !/^[\w.][\w./-]{0,199}$/.test(branch))
      || (model !== null && !(typeof model?.provider === 'string' && typeof model.model === 'string'))) throw new HttpError(400, 'invalid_input')
    const project = (await picked(reg)).find((p) => p.connection === id && p.id === b.project)
    if (!project) throw new HttpError(404, 'not_found')
    const c = await server(reg, id)
    const token = await credential(reg, c)
    const title = str(b.title, 100).trim() || text.split('\n')[0].slice(0, 80)
    await record(reg.db, reg.now(), 'owner', 't3.start', `${id}/${project.title}: ${title} (${b.mode})`)
    const v = await use(reg, c, 'start', {
      projectId: project.id, title, message: text, runtimeMode: b.mode, clientRequestId,
      ...(model ? { modelSelection: { instanceId: model.provider, model: model.model } } : {}),
      ...(branch ? { workspaceStrategy: { type: 'worktree', baseRef: branch, startFromOrigin: false } } : {}),
    }, token)
    return json({ ok: true, id: str(v.threadId) })
  } },
  { method: 'POST', path: new RegExp(`^connections/${ID}/threads/${THREAD}/messages$`), lock: 't3.send', fresh: true, run: async (reg, [id, raw], req) => {
    const b = await body(req, 128 * 1024)
    const text = message(b.message), clientRequestId = requestId(b.request)
    if (await reg.paused()) throw new HttpError(409, 'agents_paused')
    const c = await server(reg, id)
    const token = await credential(reg, c)
    const t = await readThread(reg, c, token, raw)
    await record(reg.db, reg.now(), 'owner', 't3.message', `${id}: ${t.thread.title}`)
    await use(reg, c, 'send', { threadId: t.id, message: text, mode: 'auto', clientRequestId }, token)
    return json({ ok: true })
  } },
  // Stopping is the safe direction, so it does not wait for a passkey.
  { method: 'POST', path: new RegExp(`^connections/${ID}/threads/${THREAD}/stop$`), run: async (reg, [id, raw], req) => {
    const clientRequestId = requestId((await body(req)).request)
    const c = await server(reg, id)
    const token = await credential(reg, c)
    const t = await readThread(reg, c, token, raw)
    await record(reg.db, reg.now(), 'owner', 't3.stop', `${id}: ${t.thread.title}`)
    const v = await use(reg, c, 'stop', { threadId: t.id, clientRequestId }, token)
    return json({ ok: true, running: v.status === 'interrupt_requested' })
  } },
]

export const t3: Module = {
  id: 't3',
  category: 'agents',
  sources: () => [threads],
  read: async (reg) => {
    const [k, all, hub] = [await known(reg), await servers(reg), await reg.enabled('tools')]
    return {
      hub, max: MAX_PROJECTS, sources: [k.source],
      connections: all.map((c) => ({
        id: c.id, name: c.name, enabled: !!c.enabled, link: c.url.startsWith('link://'),
        can: { start: !!c.tools.start, send: !!c.tools.send && !!c.tools.read, stop: !!c.tools.stop && !!c.tools.read, read: !!c.tools.read, projects: !!c.tools.projects },
        projects: k.chosen.filter((p) => p.connection === c.id).map(({ id, title }) => ({ id, title })), ...k.part(c.id),
      })),
    }
  },
  reads,
  writes,
  // Threads of a server that can not be read are missing for that reason alone.
  settled: async (reg, key) => {
    const k = await known(reg)
    const id = key.split(':')[1]
    if (!k.chosen.some((p) => p.connection === id)) return 'gone'
    return reg.now() - k.part(id).at > FRESH ? 'unknown' : 'ok'
  },
  attention: async (reg) => {
    const k = await known(reg)
    const now = reg.now()
    return [...new Set(k.chosen.map((p) => p.connection))].flatMap((id) => {
      const part = k.part(id)
      if (now - part.at > FRESH) return []
      return part.threads.flatMap((t): Item[] => {
        const failed = t.status === 'failed' && now - Date.parse(t.updated) / 1000 < DAY
        if (t.status !== 'waiting' && !failed) return []
        return [{ key: `t3:${id}:${t.id}:${t.status}`, module: 't3', severity: 'warn', code: failed ? 't3_failed' : 't3_waiting', params: { name: t.title, project: k.chosen.find((p) => p.id === t.project)!.title } }]
      })
    })
  },
}
