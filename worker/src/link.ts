// Orbit Link, the Cloudflare half: one Durable Object per computer holds the connection that
// the computer opened. It passes a request down and an answer up, and decides nothing.
// The computer has the last word on what it runs: Orbit can name a server, never a command.
import { poke } from './board-hub.ts'
import { herdrReport } from './herdr.ts'
import { readings, saveMetrics } from './metrics.ts'
import { host, spec } from './net.ts'
import { noticeStmt } from './notices.ts'
import { powerOffer } from './power.ts'
import { computerScan } from './security/store.ts'
import { termSocket, Terminals, terminalOffer } from './terminal.ts'
import type { Env } from './env.ts'
import { advance } from './flow.ts'
import { ACTIVE, changed, finishRun } from './run-state.ts'
import { type Progress, progressOf, urgent } from './run-progress.ts'
import { flush, retry } from './run-queue.ts'

export type Call = { server: string; hash: string; method: string; params: Record<string, unknown>; ms: number }
export type Answer = { type: 'result'; result: Record<string, unknown> } | { type: 'error'; code: string; message?: string }
export type Offer = { name: string; kind: string; hash: string }
export type RunOffer = { parallel: number; workspaces: { id: string; harness: string[]; permission: string; checks?: number; push?: boolean; merge?: boolean; ask?: boolean; local?: boolean; git?: boolean; herdr?: boolean; flow?: boolean; settle?: boolean }[] }
export type Harness = { id: string; version: string; models: { id: string; label: string }[]; efforts: string[] }
export type Step = { text: string; state: string }
export type Usage = { in: number; out: number; turns: number; cost: number }
export type RunEvent = { base?: string; ask?: string; steps?: Step[]; usage?: Usage; seq: number; kind: string; at: number; text?: string; tool?: string; ok?: boolean; code?: string; denied?: string[]; session?: string; question?: string; options?: string[] }
export type Job = { id: string; card: string; title?: string; engine?: string; branch?: string; parent?: string; update?: boolean; recheck?: boolean; workspace: string; harness: string; prompt: string; session: string; resume: boolean; from?: string; model: string; effort: string; minutes?: number; turns?: number; budget?: number; files: { name: string; data: string }[] }
export type Review = { workspace: string; card: string; action: 'approve' | 'discard' | 'push' | 'open' | 'peek' | 'merge' | 'apply' | 'pr'; title: string; message?: string; paths?: string[]; push?: boolean }

/** The computer sends "ping" every 25 seconds. Longer silence than this means it is gone. */
const SILENT = 70_000
const MAX_FRAME = 2 * 1024 * 1024
const MAX_OFFERS = 30
const REPLACED = 4000
const DESK_PER_MINUTE = 120

const now = () => Date.now()
const seconds = () => Math.floor(now() / 1000)

const RUN = /^r_[\w-]{11}$/
const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/
const KINDS = new Set(['queued', 'started', 'text', 'tool', 'plan', 'check', 'ask', 'answered', 'note', 'diff', 'done'])
const PERMISSIONS = ['default', 'accept-edits', 'plan', 'full']
/** The computer stops at 20 MB of output; this is the net below it. */
const MAX_RUN = 25 * 1024 * 1024
const MAX_PAGE = 1024 * 1024
const WAIT = 20_000
const at = (seq: number) => String(seq).padStart(9, '0')

/** What a computer says about changing its link.json from here: right away, after a yes there, or it can not write it. */
const MANAGE = ['direct', 'confirm', 'readonly']

/** Rebuilds the list from known fields only. */
export function offers(v: unknown): Offer[] | null {
  if (!Array.isArray(v) || v.length > MAX_OFFERS) return null
  const out: Offer[] = []
  for (const o of v) {
    if (typeof o?.name !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(o.name) || !['command', 'http', 'socket'].includes(o.kind) || !/^[0-9a-f]{16}$/.test(o.hash) || out.some((x) => x.name === o.name)) return null
    out.push({ name: o.name, kind: o.kind, hash: o.hash })
  }
  return out
}

/** Like offers, for the folders where the computer runs harnesses. */
export function runOffer(v: unknown): RunOffer | null {
  const o = v as RunOffer
  if (!o || !Array.isArray(o.workspaces) || o.workspaces.length > MAX_OFFERS || !Number.isInteger(o.parallel)) return null
  const workspaces: RunOffer['workspaces'] = []
  for (const w of o.workspaces) {
    if (typeof w?.id !== 'string' || !NAME.test(w.id) || !PERMISSIONS.includes(w.permission) || !Array.isArray(w.harness) || !w.harness.length || w.harness.length > 6 || !w.harness.every((h) => typeof h === 'string' && NAME.test(h)) || workspaces.some((x) => x.id === w.id)) return null
    workspaces.push({ id: w.id, harness: w.harness, permission: w.permission, ...(Number.isInteger(w.checks) && w.checks! > 0 && w.checks! <= 5 ? { checks: w.checks } : {}), ...(w.push === true ? { push: true } : {}), ...(w.merge === true ? { merge: true } : {}), ...(w.ask === true ? { ask: true } : {}), ...(w.local === true ? { local: true } : {}), ...(w.git === true ? { git: true } : {}), ...(w.herdr === true ? { herdr: true } : {}), ...(w.flow === true ? { flow: true } : {}), ...(w.settle === true ? { settle: true } : {}) })
  }
  return { parallel: o.parallel, workspaces }
}

const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/[\]-]{0,59}$/
const EFFORT = /^[a-z]{2,10}$/

/** The harnesses of a computer, from known fields only. Names that do not fit are left out. */
export function catalogOf(v: unknown): Harness[] | null {
  if (!Array.isArray(v) || v.length > 10) return null
  const out: Harness[] = []
  for (const h of v) {
    if (typeof h?.id !== 'string' || !NAME.test(h.id) || out.some((x) => x.id === h.id)) return null
    const models = (Array.isArray(h.models) ? h.models : []).filter((m: any) => typeof m?.id === 'string' && MODEL.test(m.id)).slice(0, 80)
      .map((m: any) => ({ id: m.id as string, label: typeof m.label === 'string' ? m.label.slice(0, 80) : '' }))
    const efforts = (Array.isArray(h.efforts) ? h.efforts : []).filter((e: unknown) => typeof e === 'string' && EFFORT.test(e)).slice(0, 8) as string[]
    out.push({ id: h.id, version: typeof h.version === 'string' ? h.version.slice(0, 40) : '', models, efforts })
  }
  return out
}

/** Rebuilds an event from known fields, within their sizes. */
function event(v: any): RunEvent | null {
  if (!Number.isInteger(v?.seq) || v.seq < 1 || !KINDS.has(v.kind)) return null
  const e: RunEvent = { seq: v.seq, kind: v.kind, at: Number.isInteger(v.at) ? v.at : seconds() }
  if (typeof v.text === 'string') e.text = v.text.slice(0, 32 * 1024)
  if (typeof v.tool === 'string') e.tool = v.tool.slice(0, 100)
  if (typeof v.code === 'string') e.code = v.code.slice(0, 40)
  if (typeof v.base === 'string' && /^[0-9a-f]{40,64}$/.test(v.base)) e.base = v.base
  if (v.ok === true) e.ok = true
  if (typeof v.ask === 'string' && /^a_[a-f0-9]{12}$/.test(v.ask)) e.ask = v.ask
  if (Array.isArray(v.steps)) e.steps = v.steps.filter((s: any) => typeof s?.text === 'string').slice(0, 30).map((s: any) => ({ text: s.text.slice(0, 310), state: ['in_progress', 'completed'].includes(s.state) ? s.state : 'pending' }))
  if (v.usage && typeof v.usage === 'object') {
    const n = (x: unknown) => (typeof x === 'number' && x >= 0 && x < 1e10 ? x : 0)
    e.usage = { in: Math.round(n(v.usage.in)), out: Math.round(n(v.usage.out)), turns: Math.round(n(v.usage.turns)), cost: n(v.usage.cost) }
  }
  if (typeof v.session === 'string' && /^[A-Za-z0-9][\w-]{7,79}$/.test(v.session)) e.session = v.session
  if (typeof v.question === 'string' && v.question.trim()) {
    e.question = v.question.slice(0, 2100)
    e.options = Array.isArray(v.options) ? v.options.filter((o: unknown) => typeof o === 'string').slice(0, 6).map((o: string) => o.slice(0, 310)) : []
  }
  if (Array.isArray(v.denied)) e.denied = v.denied.filter((d: unknown) => typeof d === 'string').slice(0, 20).map((d: string) => d.slice(0, 400))
  return e
}

export class LinkHub {
  private state: DurableObjectState
  private env: Env
  private waiting = new Map<string, (a: Answer) => void>()
  /** Pages waiting for more output of a run. */
  private readers = new Map<string, Set<() => void>>()
  private lanes = new Map<string, Promise<void>>()
  private watchSent = 0
  private terms: Terminals
  /** Requests of the desktop app in the running minute. */
  private asked = { since: 0, n: 0 }

  constructor(state: DurableObjectState, env: Env) {
    this.state = state
    this.env = env
    this.terms = new Terminals(state, env, (m) => this.send(m))
    // Answered by Cloudflare without waking this object.
    state.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  private live(): WebSocket | undefined {
    return this.state.getWebSockets().find((ws) => {
      if (termSocket(ws)) return false
      const heard = Math.max((ws.deserializeAttachment() as { at: number }).at, this.state.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0)
      return ws.readyState === 1 && now() - heard < SILENT
    })
  }

  /** Only the Worker can reach this, after it checked who asks. */
  async fetch(req: Request): Promise<Response> {
    switch (new URL(req.url).pathname) {
      case '/connect': {
        await this.drop(REPLACED, 'replaced')
        const { 0: theirs, 1: ours } = new WebSocketPair()
        this.state.acceptWebSocket(ours)
        ours.serializeAttachment({ machine: req.headers.get('Orbit-Machine'), at: now() })
        return new Response(null, { status: 101, webSocket: theirs })
      }
      case '/call': return Response.json(await this.call(await req.json<Call>()))
      case '/state': return Response.json({ online: !!this.live() })
      case '/herdr': return Response.json({ online: !!this.live(), report: (await this.state.storage.get('herdr')) ?? null })
      case '/run': return Response.json({ ok: this.send({ type: 'run', ...(await req.json<Job>()) }) })
      case '/flush': {
        const { machine } = await req.json<{ machine: string }>()
        if (this.live()) await flush(this.env.DB, machine, this.job, seconds())
        return Response.json({ ok: true })
      }
      case '/flow': {
        const { card, machine } = await req.json<{ card: string; machine: string }>()
        this.step(card, machine)
        return Response.json({ ok: true })
      }
      case '/allow': return Response.json({ ok: this.send({ type: 'allow', ...(await req.json<{ id: string; ask: string; decision: string }>()) }) })
      case '/stop': return Response.json({ ok: this.send({ type: 'stop', id: (await req.json<{ id: string }>()).id }) })
      case '/ticket': {
        const t = await req.json<{ machine: string; target: string }>()
        return Response.json({ ticket: await this.terms.ticket(t.machine, t.target) })
      }
      case '/term': return this.terms.attach(new URL(req.url))
      case '/probe': {
        const { ms, ...c } = await req.json<{ app: string; tool: string; ms: number }>()
        return Response.json(await this.ask({ type: 'probe', ...c }, ms))
      }
      case '/scan': return Response.json({ ok: this.send({ type: 'scan', id: 'scan' }) })
      case '/term-end': await this.terms.endAll('closed from Orbit'); return Response.json({ ok: true })
      case '/power': {
        const c = await req.json<{ target: string; action: string }>()
        return Response.json(await this.ask({ type: 'power', ...c }, 40_000))
      }
      case '/config': return Response.json(await this.ask({ type: 'config', ...(await req.json<Record<string, unknown>>()) }, 20_000))
      case '/review': {
        const { id, ...c } = await req.json<Review & { id?: string }>()
        return Response.json(await this.ask({ type: 'review', ...c }, 200_000))
      }
      case '/git': {
        const c = await req.json<{ type: 'branches' | 'agents'; workspace: string; fetch?: boolean; content?: string; rev?: string }>()
        return Response.json(await this.ask(c, 100_000))
      }
      case '/clips': return Response.json(await this.ask({ type: 'clips', ...(await req.json<{ query: string }>()) }, 15_000))
      case '/clip': return Response.json(await this.ask({ type: 'clip', ...(await req.json<{ do: string; clip: string; pinned: boolean }>()) }, 15_000))
      case '/files': return Response.json(await this.ask({ type: 'files', ...(await req.json<{ workspace: string }>()) }, 20_000))
      case '/log': {
        const q = new URL(req.url).searchParams
        return Response.json(await this.log(q.get('run') ?? '', Number(q.get('after')) || 0, q.get('wait') === '1'))
      }
      case '/forget': {
        for (const id of (await req.json<{ ids: string[] }>()).ids) await this.forget(id)
        return Response.json({ ok: true })
      }
      case '/close': await this.drop(1000, 'closed'); return Response.json({ ok: true })
      default: return new Response(null, { status: 404 })
    }
  }

  private job = (j: Job) => this.send({ type: 'run', ...j })

  private send(m: Record<string, unknown>): boolean {
    const ws = this.live()
    if (!ws) return false
    try { ws.send(JSON.stringify(m)) } catch { return false }
    return true
  }

  private async log(run: string, after: number, wait: boolean): Promise<{ events: RunEvent[] }> {
    // Somebody is looking: the computer sends more often for a while.
    if (now() - this.watchSent > 30_000 && this.send({ type: 'watch', id: 'watch', on: true })) this.watchSent = now()
    const read = async () => {
      const rows = await this.state.storage.list<RunEvent[]>({ prefix: `e:${run}:`, startAfter: `e:${run}:${at(after)}`, limit: 100 })
      const events: RunEvent[] = []
      let size = 0
      for (const row of rows.values()) {
        for (const e of row) if (e.seq > after) { events.push(e); size += e.text?.length ?? 0 }
        if (size > MAX_PAGE) break
      }
      return events
    }
    let events = await read()
    if (!events.length && wait) {
      let done!: () => void
      const news = new Promise<void>((r) => { done = r })
      const all = this.readers.get(run) ?? new Set()
      this.readers.set(run, all.add(done))
      const timer = setTimeout(done, WAIT)
      await news
      clearTimeout(timer)
      all.delete(done)
      if (!all.size) this.readers.delete(run)
      events = await read()
    }
    return { events }
  }

  private async forget(run: string) {
    if (!RUN.test(run)) return
    for (;;) {
      const keys = [...(await this.state.storage.list({ prefix: `e:${run}:`, limit: 128 })).keys()]
      if (!keys.length) break
      await this.state.storage.delete(keys)
    }
    await this.state.storage.delete([`n:${run}`, `p:${run}`])
  }

  /**
   * The messages of one run are stored one after another. The database answers in any order, and a
   * message that overtook an earlier one used to make the earlier one look already stored.
   */
  private events(ws: WebSocket, m: Record<string, any>): Promise<void> {
    if (typeof m.id !== 'string' || !RUN.test(m.id) || !Array.isArray(m.events) || !m.events.length) return Promise.resolve()
    const id = m.id
    const next = (this.lanes.get(id) ?? Promise.resolve()).then(async () => {
      // An earlier message failed and closed the connection: the computer sends both again.
      if (ws.readyState !== 1) return
      try { await this.store(ws, m) } catch (e) {
        try { ws.close(1011, 'try again') } catch { /* already gone */ }
        throw e
      }
    })
    const settled = next.catch(() => {})
    this.lanes.set(id, settled)
    void settled.then(() => { if (this.lanes.get(id) === settled) this.lanes.delete(id) })
    return next
  }

  /** Stores what a computer says about a run of its own, once, and confirms it. */
  private async store(ws: WebSocket, m: Record<string, any>) {
    const list = (m.events as unknown[]).map(event)
    if (list.some((e) => !e)) return
    const all = list as RunEvent[]
    const confirm = () => this.send({ type: 'ack', id: m.id, seq: all.at(-1)!.seq })
    const { machine } = ws.deserializeAttachment() as { machine: string }
    const db = this.env.DB
    const run = await db.prepare('SELECT machine, state FROM runs WHERE id = ?').bind(m.id).first<{ machine: string; state: string }>()
    if (run && run.machine !== machine) return
    const over = !run || (run.state !== 'queued' && run.state !== 'running')
    const seen = (await this.state.storage.get<{ seq: number; size: number }>(`n:${m.id}`)) ?? { seq: 0, size: 0 }
    const fresh = all.filter((e) => e.seq > seen.seq)
    // A run that Orbit gave up on, or whose card is gone, must not go on working.
    if (over && !fresh.some((e) => e.kind === 'done')) this.send({ type: 'stop', id: m.id })
    if (!run || !fresh.length) return void confirm()

    // The database first: if it fails, nothing is confirmed and the computer sends again.
    const started = fresh.find((e) => e.kind === 'started')
    if (started) await db.batch([db.prepare("UPDATE runs SET state = 'running', started_at = ?, branch = ? WHERE id = ? AND state = 'queued'").bind(seconds(), (started.text ?? '').slice(0, 100), m.id), changed(db)])
    const end = fresh.find((e) => e.kind === 'done')
    const news = await this.progress(m.id, fresh)
    if (end) await finishRun(db, m.id, { ok: !!end.ok, code: end.code ?? 'failed', summary: (end.text ?? '').slice(0, 8200), denied: end.denied ?? [], usage: end.usage, session: end.session, question: end.question ? { question: end.question, options: end.options ?? [] } : null }, seconds())

    // A run that waits for a yes is news: it stops until there is one.
    if (!end && fresh.some((e) => e.kind === 'ask')) {
      const c = await db.prepare('SELECT c.id, c.title FROM runs r JOIN cards c ON c.id = r.card_id WHERE r.id = ?').bind(m.id).first<{ id: string; title: string }>()
      if (c) await db.batch([noticeStmt(db, seconds(), { category: 'agents', module: 'kanban', level: 'warn', code: 'run_allow', params: { title: c.title }, key: `allow:${c.id}`, href: '/kanban/runs' }), changed(db)])
    }
    if (end && !end.ok) await retry(db, m.id, this.job, seconds())
    if (end) {
      const of = await db.prepare('SELECT card_id FROM runs WHERE id = ?').bind(m.id).first<{ card_id: string }>()
      if (of) this.step(of.card_id, machine)
    }

    const size = seen.size + fresh.reduce((n, e) => n + (e.text?.length ?? 0) + 40, 0)
    const last = fresh.at(-1)!.seq
    await this.state.storage.put({ [`n:${m.id}`]: { seq: last, size }, ...(seen.size < MAX_RUN || end ? { [`e:${m.id}:${at(last)}`]: fresh } : {}) })
    confirm()
    for (const done of this.readers.get(m.id) ?? []) done()
    if (started || end || news) await poke(this.env)
  }

  /** Keeps how far a run is for the board. A step that is like the last one is written at most every few seconds. */
  private async progress(run: string, events: RunEvent[]): Promise<boolean> {
    const at = `p:${run}`
    const before = (await this.state.storage.get<{ p: Progress; at: number }>(at)) ?? { p: {}, at: 0 }
    const p = progressOf(before.p, events)
    if (JSON.stringify(p) === JSON.stringify(before.p)) return false
    const due = events.some(urgent) || now() - before.at > 8000
    await this.state.storage.put({ [at]: { p, at: due ? now() : before.at } })
    if (!due) return false
    await this.env.DB.batch([this.env.DB.prepare('UPDATE runs SET progress = ? WHERE id = ?').bind(JSON.stringify(p), run), changed(this.env.DB)])
    return true
  }

  private async drop(code: number, reason: string) {
    await this.terms.endAll('the connection to the computer ended')
    for (const ws of this.state.getWebSockets()) if (!termSocket(ws)) try { ws.close(code, reason) } catch { /* already gone */ }
    this.lost()
  }

  /** The request was sent, so the tool may have run. That is not the same as offline. */
  private lost() {
    for (const done of this.waiting.values()) done({ type: 'error', code: 'link_lost' })
  }

  private call({ ms, ...c }: Call): Promise<Answer> {
    return this.ask({ type: 'call', ms, ...c }, ms)
  }

  private async ask(what: Record<string, unknown>, ms: number): Promise<Answer> {
    const ws = this.live()
    if (!ws) return { type: 'error', code: 'machine_offline' }
    const id = crypto.randomUUID()
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await new Promise<Answer>((done) => {
        this.waiting.set(id, done)
        timer = setTimeout(() => done({ type: 'error', code: 'no_answer' }), ms)
        try { ws.send(JSON.stringify({ ...what, id })) } catch { done({ type: 'error', code: 'machine_offline' }) }
      })
    } finally {
      clearTimeout(timer)
      this.waiting.delete(id)
    }
  }

  async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    if (typeof data !== 'string' || data.length > MAX_FRAME) return ws.close(1009, 'too large')
    if (termSocket(ws)) return this.terms.browser(ws, data)
    let m: Record<string, any>
    try { m = JSON.parse(data) } catch { return ws.close(1007, 'not JSON') }
    if (m?.type === 'result' && m.result && typeof m.result === 'object') this.waiting.get(m.id)?.({ type: 'result', result: m.result })
    else if (m?.type === 'error') this.waiting.get(m.id)?.({ type: 'error', code: String(m.code), message: typeof m.message === 'string' ? m.message.slice(0, 500) : undefined })
    else if (m?.type === 'events') await this.events(ws, m)
    else if (m?.type === 'hello') await this.hello(ws, m)
    else if (m?.type === 'catalog') await this.catalog(ws, m.harnesses)
    else if (m?.type === 'metrics') await this.metrics(ws, m.readings)
    else if (m?.type === 'scan') await this.scan(ws, m)
    else if (m?.type === 'desk') await this.desk(ws, m)
    else if (m?.type === 'herdr') await this.herdr(m)
    else if (m?.type === 'term' || m?.type === 'term-closed') await this.terms.computer(m.id, m.data, m.type === 'term-closed')
  }

  /** What the owner runs in Herdr on this computer. Kept here only, so it costs D1 nothing. */
  private async herdr(m: Record<string, unknown>) {
    const report = herdrReport(m)
    if (report) await this.state.storage.put({ herdr: { ...report, at: seconds() } })
  }

  /** The desktop app on this computer asks something. What it may do is decided in desk.ts. */
  private async desk(ws: WebSocket, m: Record<string, unknown>) {
    if (typeof m.id !== 'string' || m.id.length > 64) return
    if (now() - this.asked.since >= 60_000) this.asked = { since: now(), n: 0 }
    const { machine } = ws.deserializeAttachment() as { machine: string }
    // Loaded here because the modules import this file.
    const reply = ++this.asked.n > DESK_PER_MINUTE ? { ok: false, code: 'too_busy' } : await (await import('./desk.ts')).desk((await import('./app.ts')).registryFor(this.env), machine, m)
    try { ws.send(JSON.stringify({ type: 'desk', id: m.id, ...reply })) } catch { /* it asks again */ }
  }

  /** Follows the hello of a computer that runs harnesses, and again each hour. */
  private async catalog(ws: WebSocket, v: unknown) {
    const list = catalogOf(v)
    if (!list) return
    const { machine } = ws.deserializeAttachment() as { machine: string }
    const db = this.env.DB
    const next = JSON.stringify(list)
    const r = await db.prepare('UPDATE machines SET catalog = ? WHERE id = ? AND catalog <> ?').bind(next, machine, next).run()
    if (r.meta.changes) { await changed(db).run(); await poke(this.env) }
  }

  /** Each save is a row written, so a computer can not send more often than it should. */
  private async metrics(ws: WebSocket, v: unknown) {
    const a = ws.deserializeAttachment() as { machine: string; measured?: number }
    const list = readings(v)
    if (!list || (a.measured && Date.now() - a.measured < 30_000)) return
    ws.serializeAttachment({ ...a, measured: Date.now() })
    await saveMetrics({ db: this.env.DB, now: seconds() }, a.machine, list)
  }

  /** Only a computer whose file switches scanning on is listened to. */
  private async scan(ws: WebSocket, m: Record<string, unknown>) {
    const { machine } = ws.deserializeAttachment() as { machine: string }
    const db = this.env.DB
    const on = await db.prepare("SELECT 1 FROM machines WHERE id = ? AND enabled = 1 AND scan <> ''").bind(machine).first()
    if (!on || (await db.prepare("SELECT 1 FROM modules WHERE id = 'security' AND enabled = 0").first())) return
    await computerScan(db, seconds(), machine, m)
    await db.batch([changed(db)])
  }

  /** One step of a flow after the other. It is not awaited: joining asks this same computer,
   *  whose answer comes in on the connection that brought us here. */
  private stepping: Promise<unknown> = Promise.resolve()
  private step(card: string, machine: string) {
    const on = { send: this.job, join: (what: Record<string, unknown>) => this.ask(what, 200_000) }
    this.stepping = this.stepping.then(() => advance(this.env.DB, card, on, seconds())).then(() => poke(this.env)).catch((e) => console.error('flow', machine, String(e).slice(0, 200)))
    this.state.waitUntil(this.stepping)
  }

  private async hello(ws: WebSocket, m: Record<string, unknown>) {
    const list = offers(m.servers)
    if (!list) return ws.close(1008, 'bad hello')
    const { machine, at: since } = ws.deserializeAttachment() as { machine: string; at: number }
    const db = this.env.DB
    const runs = m.runs ? runOffer(m.runs) : null
    const power = m.power ? powerOffer(m.power) : null
    const terminals = m.terminals ? terminalOffer(m.terminals) : null
    const manage = MANAGE.includes(m.manage as string) ? (m.manage as string) : ''
    const scan = Array.isArray(m.scan) ? m.scan.filter((s): s is string => typeof s === 'string' && /^[a-z]{2,20}$/.test(s)).slice(0, 10) : []
    const hardware = m.specs as { host?: unknown } | undefined
    const name = host(hardware?.host)
    const own = spec(hardware)
    await db.batch([
      db.prepare(`UPDATE machines SET catalog = CASE WHEN ? THEN catalog ELSE '' END, offers = ?, runs = ?, power = ?, terminals = ?, version = ?, host = ?, manage = ?, scan = ?, seen_at = ? WHERE id = ?`).bind(m.catalog === true ? 1 : 0, JSON.stringify(list), runs ? JSON.stringify(runs) : '', power?.length ? JSON.stringify(power) : '', terminals?.length ? JSON.stringify(terminals) : '', String(m.version ?? '').slice(0, 40), name ?? '', manage, scan.length ? JSON.stringify(scan) : '', seconds(), machine),
      // Whatever was wrong may be fixed now, so the next run checks these servers again.
      db.prepare('UPDATE connections SET checked_at = 0 WHERE url LIKE ?').bind(`link://${machine}/%`),
      ...(name && own ? [db.prepare('INSERT INTO device_specs VALUES (?,?,?) ON CONFLICT(name) DO UPDATE SET data = excluded.data, seen_at = excluded.seen_at WHERE data <> excluded.data').bind(name, JSON.stringify(own), seconds())] : []),
      changed(db),
    ])
    // A run from before this connection that the computer does not know never reached it, or
    // its files are gone.
    const known = new Set(Array.isArray(m.active) ? m.active : [])
    const { results } = await db.prepare(`SELECT id FROM runs WHERE machine = ? AND state IN ${ACTIVE} AND waiting = 0 AND created_at < ?`).bind(machine, Math.floor(since / 1000)).all<{ id: string }>()
    for (const r of results) {
      if (known.has(r.id)) continue
      await finishRun(db, r.id, { ok: false, code: 'lost', summary: '', denied: [] }, seconds())
      await retry(db, r.id, this.job, seconds())
    }
    // An app that was connected while this computer was away proves itself now. The answer is not
    // awaited: the call itself is what Orbit records.
    const waiting = await db.prepare('SELECT app, proof FROM app_links WHERE machine = ? AND ok_at = 0').bind(machine).all<{ app: string; proof: string }>()
    for (const w of waiting.results) this.send({ type: 'probe', id: crypto.randomUUID(), app: w.app, tool: w.proof })
    await flush(db, machine, this.job, seconds())
    const going = await db.prepare("SELECT card_id FROM flows WHERE machine = ? AND state IN ('going', 'stuck')").bind(machine).all<{ card_id: string }>()
    for (const f of going.results) this.step(f.card_id, machine)
    await poke(this.env)
  }

  async webSocketClose(ws: WebSocket) {
    if (termSocket(ws)) return this.terms.end(ws, 'closed')
    // The computer's ssh ends with its connection.
    await this.terms.endAll('the connection to the computer broke')
    if (this.live()) return // the old connection of a computer that is already back
    this.lost()
    const { machine } = ws.deserializeAttachment() as { machine: string }
    const db = this.env.DB
    await db.batch([db.prepare('UPDATE machines SET seen_at = ? WHERE id = ?').bind(seconds(), machine), changed(db)])
    await poke(this.env)
  }

  webSocketError(ws: WebSocket) { return this.webSocketClose(ws) }
}
