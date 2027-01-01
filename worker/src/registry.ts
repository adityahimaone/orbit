// The contract every Orbit feature implements, plus polling, attention items and the
// per-module kill switch.
import { alertSettings, dispatch } from './alerts.ts'
import { keepCalls } from './agents.ts'
import { wait } from './approvals.ts'
import { carefulFor } from './careful.ts'
import { type Deps, type Env, seconds } from './env.ts'
import { type Actor, type Event, insertEvent, keepEvents, keepRuns } from './events.ts'
import { itemPath } from '../../web/src/paths.ts'
import { type Category, categoryOf, KEEP_NOTICES, noticeStmt } from './notices.ts'
import { pushes, pushSettings } from './push.ts'
import type { LockId } from './locks.ts'
import { sessionSettings } from './session.ts'
import type { Piece } from './topology.ts'
import { choice, type Setting, Settings, type Value } from './settings.ts'
import { Upstreams } from './upstreams.ts'
import { HttpError } from './util.ts'

export type Source = {
  name: string
  interval: number
  staleAfter: number
  /** Hidden until it has reported once. */
  optional?: boolean
  /** A pushed source that has nothing to re-check until it has reported once. */
  dormant?: boolean
  /** The most subrequests one run makes. Decides how many sources fit in one cron tick. */
  cost?: number
  /** Runs on every cron tick, next to the most overdue sources. */
  always?: boolean
  /** Pulled by the cron trigger. Sources without it are pushed by the agent. */
  /** Says whether there is work at all, so that an idle source does not take the turn of another. */
  due?: (reg: Registry) => Promise<boolean>
  fetch?: (reg: Registry) => Promise<{ payload: unknown; at: number }>
  /** Events worth logging when new data replaces old. */
  diff?: (before: unknown, after: unknown) => Omit<Event, 'actor' | 'module' | 'source'>[]
  /**
   * A pushed source: the part of a report that its module's attention reads. A report that leaves
   * it as it was is stored without working the items out again. Without it, the whole report counts.
   */
  signature?: (payload: unknown) => string
}

/** `code` and `params` are translated by the browser; `detail` is technical text shown as is. */
export type Item = { key: string; module: string; severity: 'danger' | 'warn'; code: string; params: Record<string, string | number>; detail?: string }
export type State = { source: string; state: 'live' | 'stale' | 'never'; ok_at: number; tried_at: number; error?: string; payload?: unknown }

/** `own`: the write fetched what it needs itself, so the module's sources are not pulled after it. `fresh`: needs a recent passkey login. `confirm`: needs a PIN or passkey in this very request. */
export type Write = { method: string; path: RegExp; own?: boolean; run: (reg: Registry, match: string[], req: Request) => Promise<Response> } & (
  // A write that asks for the passkey names its lock, so the owner can switch it off.
  | { fresh?: never; confirm?: never; lock?: never }
  | { fresh: boolean | ((reg: Registry, match: string[]) => Promise<boolean>); confirm?: never; lock: LockId }
  | { confirm: true; fresh?: never; lock: LockId }
)

/** GET paths next to `list`. */
export type Read = { path: RegExp; run: (reg: Registry, match: string[], query: URLSearchParams) => Promise<unknown> }

/** One notification for the owner's devices. The same key is never sent twice; `ttl` is how long it is worth delivering. */
export type Reminder = { key: string; title: string; body: string; href: string; ttl: number }

export type Settled = 'ok' | 'gone' | 'unknown'

export interface Module {
  id: string
  sources: (env: Env) => Source[]
  read: (reg: Registry) => Promise<unknown>
  reads?: Read[]
  writes?: Write[]
  attention: (reg: Registry) => Promise<Item[]>
  /** What this module knows about how things hang together, for the map on the Hub. */
  topology?: (reg: Registry) => Promise<Piece>
  /** Where its items sit in the bell. `system` when left out. */
  category?: Category
  /**
   * Modules with this can send alerts. An item can also leave the list because nobody can see it
   * any more, so this says what became of it: fixed, no longer watched, or not known yet.
   */
  settled?: (reg: Registry, key: string) => Promise<Settled>
  /** Sends alerts unless the owner switched it off. Without it the owner has to switch it on. */
  alerts?: boolean
  samples?: (reg: Registry) => Promise<Record<string, number>>
  /** A short message once a day, at the chosen hour. Sent with the alerts, under their switches. */
  briefing?: { at: Setting; text: (reg: Registry, lang: 'en' | 'id') => Promise<string> }
  /** What is worth a notification right now. Asked every minute while a device is signed up, so it reads only what is stored. */
  reminders?: (reg: Registry, lang: 'en' | 'id') => Promise<Reminder[]>
  /** Keys start with `modules.<id>.`. They are hidden, but kept, while the module is off. */
  settings?: Setting[]
}

/** One chart point per key and this many seconds, see `record`. */
export const BUCKET = 600
/** A Worker on the Free plan may make 50 subrequests. Probes and alerts, which run on every tick, take up to 14. */
const BUDGET = 34
/** Parsing answers costs CPU, which the Free plan limits too. */
const PER_TICK = 4
const COST = 10
const KEEP = 7 * 86400
/** The stored row of one source, see `row`. Exported for callers that fold it into a batch. */
export const ROW_SQL = 'SELECT payload, ok_at, tried_at, error, logged_at FROM source_state WHERE source = ?'
export type SourceRow = { payload: string | null; ok_at: number | null; tried_at: number; error: string; logged_at: number }

export class Registry {
  readonly settings: Settings
  /** Which outside services are cut off, see upstreams.ts. */
  readonly upstreams: Upstreams
  /** One switch for every module that can send alerts. */
  readonly sending: Map<string, Setting<boolean>>
  constructor(readonly env: Env, readonly deps: Deps, readonly modules: Module[]) {
    this.sending = new Map(modules.filter((m) => m.settled).map((m) => [m.id, choice(`notifications.send.${m.id}`, { options: [true, false], default: !!m.alerts, module: m.id })]))
    this.upstreams = new Upstreams(env.DB, () => seconds(deps))
    this.settings = new Settings(env.DB, [...sessionSettings, ...alertSettings, ...pushSettings, ...this.sending.values(), wait, carefulFor, keepEvents, keepCalls, keepRuns, ...modules.flatMap((m) => m.settings ?? [])])
  }

  /** The value of a setting: `await reg.setting(idle)`. */
  setting<T extends Value>(def: Setting<T>) {
    return this.settings.get(def)
  }

  get db() { return this.env.DB }

  private cache = new Map<string, Promise<unknown>>()

  /**
   * One read per request or cron tick, however many modules ask. D1 counts every row read
   * against a daily limit. Whoever writes what a memo holds calls `forget` afterwards.
   */
  memo<T>(key: string, load: () => Promise<T>): Promise<T> {
    let hit = this.cache.get(key) as Promise<T> | undefined
    if (!hit) {
      this.cache.set(key, (hit = load()))
      hit.catch(() => this.cache.delete(key))
    }
    return hit
  }

  forget() {
    this.cache.clear()
  }

  /** What a check or a write of its own tables can change: not the module switches and not the sources. */
  private forgetDerived() {
    for (const key of this.cache.keys()) if (key !== 'off' && !key.startsWith('source:')) this.cache.delete(key)
  }

  /** The stored row of one source. `succeed` and `failed` forget it. */
  row(source: string) {
    return this.memo(`source:${source}`, () => this.db.prepare(ROW_SQL).bind(source).first<SourceRow>())
  }
  now() { return seconds(this.deps) }

  module(id: string) {
    return this.modules.find((m) => m.id === id)
  }

  source(name: string) {
    for (const module of this.modules) {
      const source = module.sources(this.env).find((s) => s.name === name)
      if (source) return { module, source }
    }
  }

  disabled() {
    return this.memo('off', async () => new Set((await this.db.prepare('SELECT id FROM modules WHERE enabled = 0').all<{ id: string }>()).results.map((r) => r.id)))
  }

  async enabled(id: string) {
    return !(await this.disabled()).has(id)
  }

  async setEnabled(id: string, on: boolean) {
    await this.db.prepare('INSERT INTO modules VALUES (?,?) ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled').bind(id, on ? 1 : 0).run()
    this.forget()
  }

  /** Tells open tabs that something changed. */
  changed() {
    return this.db.prepare("INSERT INTO meta VALUES ('rev', 1) ON CONFLICT(key) DO UPDATE SET value = value + 1").run()
  }

  /** When the last cron run got through its checks and alerts. The agent watches this. */
  async cronAt() {
    return (await this.db.prepare("SELECT value FROM meta WHERE key = 'cron'").first<{ value: number }>())?.value ?? 0
  }

  /** Since when all agents are paused by the emergency button, or 0. See emergency.ts. */
  async paused() {
    return (await this.db.prepare("SELECT value FROM meta WHERE key = 'paused'").first<{ value: number }>())?.value ?? 0
  }

  async rev() {
    return (await this.db.prepare("SELECT value FROM meta WHERE key = 'rev'").first<{ value: number }>())?.value ?? 0
  }

  /** Cached data with its age. A failed fetch never moves ok_at, so old data can not look live. */
  async state(s: Source): Promise<State> {
    const r = await this.row(s.name)
    const out: State = { source: s.name, state: 'never', ok_at: 0, tried_at: r?.tried_at ?? 0, ...(r?.error ? { error: r.error } : {}) }
    if (!r || r.ok_at === null) return out
    out.ok_at = r.ok_at
    out.state = this.now() - r.ok_at > s.staleAfter ? 'stale' : 'live'
    out.payload = r.payload === null ? null : JSON.parse(r.payload)
    return out
  }

  /**
   * Stores fresh data. The log gets a line when the outcome changes, when a person asked,
   * and otherwise at most once an hour, so a 1-minute source does not flood it.
   */
  async succeed(source: string, payload: unknown, at: number, actor: Actor) {
    const { module, source: def } = this.source(source)!
    const old = await this.row(source)
    const now = this.now()
    const log = actor === 'user' || !old || old.ok_at === null || !!old.error || now - old.logged_at >= 3600
    const events: Event[] = log ? [{ kind: 'sync', module: module.id, source, actor, action: 'sync.ok', level: 'info', status: 'ok' }] : []
    if (def.diff && old?.payload) {
      for (const e of def.diff(JSON.parse(old.payload), payload)) events.push({ ...e, module: module.id, source, actor })
    }
    await this.db.batch([
      this.db.prepare(`INSERT INTO source_state (source, payload, ok_at, tried_at, error, logged_at) VALUES (?,?,?,?,'',?)
        ON CONFLICT(source) DO UPDATE SET payload=excluded.payload, ok_at=excluded.ok_at, tried_at=excluded.tried_at, error='', logged_at=excluded.logged_at`)
        .bind(source, JSON.stringify(payload), at, now, log ? now : old!.logged_at),
      ...events.map((e) => insertEvent(this.db, now, e)),
    ])
    this.cache.delete(`source:${source}`)
    this.forgetDerived()
  }

  async failed(source: string, error: string, actor: Actor) {
    const { module } = this.source(source)!
    const old = await this.row(source)
    const now = this.now()
    const message = error.slice(0, 300)
    const log = actor === 'user' || old?.error !== message || now - old.logged_at >= 3600
    await this.db.batch([
      this.db.prepare(`INSERT INTO source_state (source, tried_at, error, logged_at) VALUES (?,?,?,?)
        ON CONFLICT(source) DO UPDATE SET tried_at=excluded.tried_at, error=excluded.error, logged_at=excluded.logged_at`)
        .bind(source, now, message, log ? now : old!.logged_at),
      ...(log ? [insertEvent(this.db, now, { kind: 'sync', module: module.id, source, actor, action: 'sync.failed', level: 'error', status: 'error', params: { error: message } })] : []),
    ])
    this.cache.delete(`source:${source}`)
    this.forgetDerived()
  }

  /** Runs one pulled source and re-evaluates its module. */
  async poll(module: Module, source: Source, actor: Actor) {
    if (!source.fetch || !(await this.enabled(module.id))) return
    try {
      const { payload, at } = await source.fetch(this)
      await this.succeed(source.name, payload, at, actor)
    } catch (e) {
      await this.failed(source.name, e instanceof Error ? e.message : 'failed', actor)
    }
    await this.settle(module, actor)
  }

  /**
   * After new data or a write: attention items, chart samples, and the change marker. Every row
   * written counts against a daily limit, so a run that changes nothing writes nothing here.
   * The marker moves only for what should show at once: every open page reads all it shows again
   * when it does. Fresh numbers that raise no item arrive with the page's own refresh.
   */
  async settle(module: Module, actor: Actor) {
    this.forgetDerived()
    const moved = await this.refresh(module, actor)
    const values = (await module.samples?.(this)) ?? {}
    values['attention.open'] = (await this.open()).length
    await this.record(this.now(), values)
    if (moved || actor === 'user') await this.changed()
  }

  /** Writes the attention items that appeared, changed or are gone, atomically. True if any did. */
  async refresh(module: Module, actor: Actor) {
    const items = await module.attention(this)
    const now = this.now()
    const { results: before } = await this.db.prepare('SELECT key, severity, title, params, detail FROM attention WHERE module = ? AND resolved_at IS NULL')
      .bind(module.id).all<{ key: string; severity: string; title: string; params: string; detail: string }>()
    const had = new Map(before.map((r) => [r.key, r]))
    const has = new Set(items.map((i) => i.key))
    const note = (action: string, status: 'open' | 'resolved', severity: string, code: string, params: Record<string, unknown>) =>
      insertEvent(this.db, now, { kind: 'attention', module: module.id, actor, action, status, level: severity === 'danger' ? 'error' : 'warn', target: code, params })
    const stmts: D1PreparedStatement[] = []
    for (const i of items) {
      const old = had.get(i.key)
      const params = JSON.stringify(i.params), detail = i.detail ?? ''
      if (old && old.severity === i.severity && old.title === i.code && old.params === params && old.detail === detail) continue
      stmts.push(this.db.prepare(`INSERT INTO attention (key, module, severity, title, params, detail, first_seen) VALUES (?,?,?,?,?,?,?)
        ON CONFLICT(key) DO UPDATE SET severity=excluded.severity, title=excluded.title, params=excluded.params, detail=excluded.detail,
        first_seen=CASE WHEN attention.resolved_at > 0 THEN excluded.first_seen ELSE attention.first_seen END,
        snoozed_until=CASE WHEN attention.resolved_at > 0 THEN NULL ELSE attention.snoozed_until END,
        resolved_at=NULL`).bind(i.key, module.id, i.severity, i.code, params, detail, now))
      if (!old) stmts.push(note('attention.opened', 'open', i.severity, i.code, i.params))
    }
    for (const r of before) {
      if (has.has(r.key)) continue
      stmts.push(this.db.prepare('UPDATE attention SET resolved_at = ? WHERE key = ?').bind(now, r.key), note('attention.resolved', 'resolved', r.severity, r.title, JSON.parse(r.params)))
      // What the owner just fixed by hand is no news to them.
      if (actor !== 'user') stmts.push(noticeStmt(this.db, now, { category: categoryOf(this, module.id), module: module.id, level: 'resolved', code: r.title, params: JSON.parse(r.params), key: `resolved:${r.key}`, href: itemPath({ code: r.title, module: module.id }) }))
    }
    if (stmts.length) {
      await this.db.batch(stmts)
      this.cache.delete('attention')
    }
    return stmts.length > 0
  }

  /** After a setting of a module changed. What left the list because of it was not fixed, so no message says so. */
  async retune(module: Module) {
    const before = await this.keys(module.id)
    await this.settle(module, 'user')
    const now = new Set(await this.keys(module.id))
    const dropped = before.filter((k) => !now.has(k))
    if (dropped.length) await this.db.prepare('DELETE FROM alerts WHERE key IN (SELECT value FROM json_each(?))').bind(JSON.stringify(dropped)).run()
  }

  private async keys(module: string) {
    return (await this.db.prepare('SELECT key FROM attention WHERE module = ? AND resolved_at IS NULL').bind(module).all<{ key: string }>()).results.map((r) => r.key)
  }

  /** One value per key and 10-minute slot; points older than a week are dropped. */
  async record(at: number, values: Record<string, number>) {
    const rounded = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, Math.round(v)]))
    await this.db.prepare('INSERT INTO history VALUES (?,?) ON CONFLICT(at) DO UPDATE SET data = json_patch(data, excluded.data) WHERE data <> json_patch(data, excluded.data)')
      .bind(at - (at % BUCKET), JSON.stringify(rounded)).run()
  }

  async history() {
    const { results } = await this.db.prepare('SELECT at, data FROM history WHERE at >= ? ORDER BY at').bind(this.now() - KEEP).all<{ at: number; data: string }>()
    const out: Record<string, [number, number][]> = {}
    for (const r of results) {
      for (const [key, value] of Object.entries(JSON.parse(r.data) as Record<string, number>)) (out[key] ??= []).push([r.at, value])
    }
    return out
  }

  /** Every item that is not resolved. One read, shared by all that need a part of it. */
  private unresolved() {
    return this.memo('attention', async () => (await this.db.prepare(`SELECT key, module, severity, title AS code, params, detail, first_seen, snoozed_until AS until FROM attention
      WHERE resolved_at IS NULL ORDER BY CASE severity WHEN 'danger' THEN 0 ELSE 1 END, first_seen`)
      .all<{ key: string; module: string; severity: 'danger' | 'warn'; code: string; params: string; detail: string; first_seen: number; until: number | null }>()).results)
  }

  private shown(rows: Awaited<ReturnType<Registry['unresolved']>>) {
    return rows.map(({ first_seen: _, params, ...r }) => ({ ...r, severity: r.severity as string, params: JSON.parse(params) as Record<string, unknown> }))
  }

  async firstSeen() {
    return new Map((await this.unresolved()).map((r) => [r.key, r.first_seen]))
  }

  async open() {
    const [rows, off] = await Promise.all([this.unresolved(), this.disabled()])
    const now = this.now()
    return this.shown(rows.filter((r) => (r.until ?? 0) <= now && !off.has(r.module)))
  }

  async snoozed() {
    const now = this.now()
    return this.shown((await this.unresolved()).filter((r) => (r.until ?? 0) > now).sort((a, b) => a.until! - b.until!))
  }

  /** `until` null brings the item back now. */
  async snooze(key: string, until: number | null) {
    const r = await this.db.prepare('UPDATE attention SET snoozed_until = ? WHERE key = ? AND resolved_at IS NULL RETURNING module, severity, title, params')
      .bind(until, key).first<{ module: string; severity: string; title: string; params: string }>()
    if (!r) return false
    this.forget()
    await insertEvent(this.db, this.now(), { kind: 'attention', module: r.module, actor: 'user', action: until ? 'attention.snoozed' : 'attention.woken',
      level: r.severity === 'danger' ? 'error' : 'warn', status: until ? 'snoozed' : 'open', target: r.title, params: JSON.parse(r.params) }).run()
    return true
  }

  async activity(limit: number) {
    const { results } = await this.db.prepare(`SELECT * FROM (
      SELECT first_seen AS at, 'opened' AS kind, module, title AS code, params, severity FROM attention
      UNION ALL SELECT resolved_at, 'resolved', module, title, params, severity FROM attention WHERE resolved_at > 0
      UNION ALL SELECT at, 'audit', '', action, json_object('target', target), '' FROM audit) ORDER BY at DESC LIMIT ?`).bind(limit).all<{ params: string } & Record<string, unknown>>()
    return results.map((r) => ({ ...r, params: JSON.parse(r.params) }))
  }

  async sourceList() {
    const off = await this.disabled()
    const out = []
    for (const m of this.modules) {
      for (const s of m.sources(this.env)) {
        const { payload: _, ...state } = await this.state(s)
        if (s.optional && !state.tried_at) continue
        // Missed by two whole turns: the cron can not keep up, or it is not running.
        const delayed = !!s.fetch && !off.has(m.id) && !s.due && !!state.tried_at && this.now() - state.tried_at > 3 * Math.max(s.interval, 60)
        out.push({ ...state, module: m.id, enabled: !off.has(m.id), interval_seconds: s.interval, push: !s.fetch, delayed })
      }
    }
    return out
  }

  async pollNow(name: string) {
    const hit = this.source(name)
    if (!hit) throw new HttpError(404, 'unknown_source')
    if (!hit.source.fetch) throw new HttpError(409, 'pushed_source')
    if (!(await this.enabled(hit.module.id))) throw new HttpError(403, 'module_off')
    await this.poll(hit.module, hit.source, 'user')
  }

  /**
   * One cron tick. It runs the sources marked `always`, then as many of the other overdue ones
   * as the subrequest budget allows, the latest first. The latest one always runs, so that an
   * expensive source can not be starved by cheap ones.
   */
  async tick() {
    this.forget()
    const before = await this.cronAt()
    const off = await this.disabled()
    const late: { module: Module; source: Source; late: number }[] = []
    const { results } = await this.db.prepare('SELECT source, tried_at FROM source_state').all<{ source: string; tried_at: number }>()
    const tried = new Map(results.map((r) => [r.source, r.tried_at]))
    for (const module of this.modules) {
      if (off.has(module.id)) continue
      for (const source of module.sources(this.env)) {
        if (!source.fetch || source.always) continue
        // 5 s of slack so a 1-minute source is not skipped by cron jitter.
        const behind = this.now() - (tried.get(source.name) ?? 0) - source.interval + 5
        if (behind >= 0) late.push({ module, source, late: behind / source.interval })
      }
    }
    const picked: typeof late = []
    let spent = 0
    for (const next of late.sort((a, b) => b.late - a.late)) {
      if (picked.length >= PER_TICK) break
      const cost = next.source.cost ?? COST
      if (picked.length && spent + cost > BUDGET) continue
      if (next.source.due && !(await next.source.due(this))) continue
      picked.push(next)
      spent += cost
    }
    const tenth = Math.floor(this.now() / 600) !== Math.floor(before / 600)
    for (const module of this.modules) {
      const all = off.has(module.id) ? [] : module.sources(this.env)
      const always = all.filter((s) => s.always)
      for (const source of always) await this.poll(module, source, 'cron') // re-evaluates the module too
      // Pushed sources go stale on their own; re-check so a silent agent raises an item.
      const pushed = always.length ? [] : all.filter((s) => !s.fetch && !(s.dormant && !tried.has(s.name)))
      // A report is judged when it arrives. Here only silence needs a look, and what changes
      // with time alone (a date that comes near) can wait for the next tenth minute.
      const silent = pushed.some((s) => this.now() - (tried.get(s.name) ?? 0) > s.staleAfter)
      if (pushed.length && (silent || tenth)) {
        if (await this.refresh(module, 'cron')) await this.changed()
      }
    }
    // Ahead of the slower sources, so that they can not hold an alert back.
    await dispatch(this)
    spent += await pushes(this).catch((e) => { console.error('notifications failed', e); return 0 })
    // Room for the notifications: a source that no longer fits runs a minute later.
    while (picked.length && spent > BUDGET + 2) spent -= picked.pop()!.source.cost ?? COST
    // Old rows are kept for days, so looking for them once an hour is often enough.
    const hourly = Math.floor(this.now() / 3600) !== Math.floor(before / 3600)
    await this.db.batch([
      this.db.prepare("INSERT INTO meta VALUES ('cron', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(this.now()),
      ...(hourly ? [
        this.db.prepare('DELETE FROM history WHERE at < ?').bind(this.now() - KEEP),
        this.db.prepare('DELETE FROM events WHERE at < ?').bind(this.now() - (await this.setting(keepEvents))),
        this.db.prepare('DELETE FROM notices WHERE at < ?').bind(this.now() - KEEP_NOTICES),
        ...this.settings.sweep(this.now()),
      ] : []),
    ])
    for (const { module, source } of picked) await this.poll(module, source, 'cron')
  }
}
