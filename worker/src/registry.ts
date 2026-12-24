// The contract every Orbit feature implements, plus polling, attention items and the
// per-module kill switch.
import { type Deps, type Env, seconds } from './env.ts'
import { HttpError } from './util.ts'

export type Source = {
  name: string
  interval: number
  staleAfter: number
  /** Hidden until it has reported once. */
  optional?: boolean
  /** Pulled by the cron trigger. Sources without it are pushed by the agent. */
  fetch?: (reg: Registry) => Promise<{ payload: unknown; at: number }>
}

export type Item = { key: string; module: string; severity: 'danger' | 'warn'; title: string; detail: string }
export type State = { source: string; state: 'live' | 'stale' | 'never'; ok_at: number; tried_at: number; error?: string; payload?: unknown }

export type Write = { method: string; path: RegExp; run: (reg: Registry, match: string[], req: Request) => Promise<Response> }

export interface Module {
  id: string
  sources: (env: Env) => Source[]
  read: (reg: Registry) => Promise<unknown>
  writes?: Write[]
  attention: (reg: Registry) => Promise<Item[]>
  samples?: (reg: Registry) => Promise<Record<string, number>>
}

const BUCKET = 600
const KEEP = 7 * 86400

export class Registry {
  constructor(readonly env: Env, readonly deps: Deps, readonly modules: Module[]) {}

  get db() { return this.env.DB }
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

  async disabled() {
    const { results } = await this.db.prepare('SELECT id FROM modules WHERE enabled = 0').all<{ id: string }>()
    return new Set(results.map((r) => r.id))
  }

  async enabled(id: string) {
    return !(await this.db.prepare('SELECT 1 FROM modules WHERE id = ? AND enabled = 0').bind(id).first())
  }

  async setEnabled(id: string, on: boolean) {
    await this.db.prepare('INSERT INTO modules VALUES (?,?) ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled').bind(id, on ? 1 : 0).run()
  }

  /** Tells open tabs that something changed. */
  changed() {
    return this.db.prepare("INSERT INTO meta VALUES ('rev', 1) ON CONFLICT(key) DO UPDATE SET value = value + 1").run()
  }

  async rev() {
    return (await this.db.prepare("SELECT value FROM meta WHERE key = 'rev'").first<{ value: number }>())?.value ?? 0
  }

  /** Cached data with its age. A failed fetch never moves ok_at, so old data can not look live. */
  async state(s: Source): Promise<State> {
    const r = await this.db.prepare('SELECT payload, ok_at, tried_at, error FROM source_state WHERE source = ?').bind(s.name).first<{ payload: string | null; ok_at: number | null; tried_at: number; error: string }>()
    const out: State = { source: s.name, state: 'never', ok_at: 0, tried_at: r?.tried_at ?? 0, ...(r?.error ? { error: r.error } : {}) }
    if (!r || r.ok_at === null) return out
    out.ok_at = r.ok_at
    out.state = this.now() - r.ok_at > s.staleAfter ? 'stale' : 'live'
    out.payload = r.payload === null ? null : JSON.parse(r.payload)
    return out
  }

  succeed(source: string, payload: unknown, at: number) {
    return this.db.prepare(`INSERT INTO source_state (source, payload, ok_at, tried_at, error) VALUES (?,?,?,?,'')
      ON CONFLICT(source) DO UPDATE SET payload=excluded.payload, ok_at=excluded.ok_at, tried_at=excluded.tried_at, error=''`)
      .bind(source, JSON.stringify(payload), at, this.now()).run()
  }

  failed(source: string, error: string) {
    return this.db.prepare(`INSERT INTO source_state (source, tried_at, error) VALUES (?,?,?)
      ON CONFLICT(source) DO UPDATE SET tried_at=excluded.tried_at, error=excluded.error`).bind(source, this.now(), error.slice(0, 300)).run()
  }

  /** Runs one pulled source and re-evaluates its module. */
  async poll(module: Module, source: Source) {
    if (!source.fetch || !(await this.enabled(module.id))) return
    try {
      const { payload, at } = await source.fetch(this)
      await this.succeed(source.name, payload, at)
    } catch (e) {
      await this.failed(source.name, e instanceof Error ? e.message : 'failed')
    }
    await this.settle(module)
  }

  /** After new data or a write: attention items, chart samples, and the change marker. */
  async settle(module: Module) {
    await this.refresh(module)
    const values = (await module.samples?.(this)) ?? {}
    values['attention.open'] = (await this.open()).length
    await this.record(this.now(), values)
    await this.changed()
  }

  /** Upserts attention items by stable key and resolves the ones that are gone, atomically. */
  async refresh(module: Module) {
    const items = await module.attention(this)
    const now = this.now()
    const stmts = [this.db.prepare('UPDATE attention SET resolved_at = -1 WHERE module = ? AND resolved_at IS NULL').bind(module.id)]
    for (const i of items) {
      stmts.push(this.db.prepare(`INSERT INTO attention (key, module, severity, title, detail, first_seen) VALUES (?,?,?,?,?,?)
        ON CONFLICT(key) DO UPDATE SET severity=excluded.severity, title=excluded.title, detail=excluded.detail,
        first_seen=CASE WHEN attention.resolved_at > 0 THEN excluded.first_seen ELSE attention.first_seen END,
        snoozed_until=CASE WHEN attention.resolved_at > 0 THEN NULL ELSE attention.snoozed_until END,
        resolved_at=NULL`).bind(i.key, module.id, i.severity, i.title, i.detail, now))
    }
    stmts.push(this.db.prepare('UPDATE attention SET resolved_at = ? WHERE module = ? AND resolved_at = -1').bind(now, module.id))
    await this.db.batch(stmts)
  }

  /** One value per key and 10-minute slot; points older than a week are dropped. */
  async record(at: number, values: Record<string, number>) {
    await this.db.batch([
      this.db.prepare('INSERT INTO history VALUES (?,?) ON CONFLICT(at) DO UPDATE SET data = json_patch(data, excluded.data)').bind(at - (at % BUCKET), JSON.stringify(values)),
      this.db.prepare('DELETE FROM history WHERE at < ?').bind(this.now() - KEEP),
    ])
  }

  async history() {
    const { results } = await this.db.prepare('SELECT at, data FROM history WHERE at >= ? ORDER BY at').bind(this.now() - KEEP).all<{ at: number; data: string }>()
    const out: Record<string, [number, number][]> = {}
    for (const r of results) {
      for (const [key, value] of Object.entries(JSON.parse(r.data) as Record<string, number>)) (out[key] ??= []).push([r.at, value])
    }
    return out
  }

  async open() {
    return (await this.db.prepare(`SELECT key, module, severity, title, detail FROM attention
      WHERE resolved_at IS NULL AND COALESCE(snoozed_until, 0) <= ?
      AND module NOT IN (SELECT id FROM modules WHERE enabled = 0)
      ORDER BY CASE severity WHEN 'danger' THEN 0 ELSE 1 END, first_seen`).bind(this.now()).all()).results
  }

  async snoozed() {
    return (await this.db.prepare(`SELECT key, module, severity, title, detail, snoozed_until AS until FROM attention
      WHERE resolved_at IS NULL AND snoozed_until > ? ORDER BY snoozed_until`).bind(this.now()).all()).results
  }

  async snooze(key: string, until: number | null) {
    return (await this.db.prepare('UPDATE attention SET snoozed_until = ? WHERE key = ? AND resolved_at IS NULL').bind(until, key).run()).meta.changes === 1
  }

  async activity(limit: number) {
    return (await this.db.prepare(`SELECT * FROM (
      SELECT first_seen AS at, 'opened' AS kind, module, title, severity FROM attention
      UNION ALL SELECT resolved_at, 'resolved', module, title, severity FROM attention WHERE resolved_at > 0
      UNION ALL SELECT at, 'audit', '', action, '' FROM audit) ORDER BY at DESC LIMIT ?`).bind(limit).all()).results
  }

  async sourceList() {
    const off = await this.disabled()
    const out = []
    for (const m of this.modules) {
      for (const s of m.sources(this.env)) {
        const { payload: _, ...state } = await this.state(s)
        if (s.optional && !state.tried_at) continue
        out.push({ ...state, module: m.id, enabled: !off.has(m.id), interval_seconds: s.interval, push: !s.fetch })
      }
    }
    return out
  }

  async pollNow(name: string) {
    const hit = this.source(name)
    if (!hit) throw new HttpError(404, 'sumber tidak dikenal')
    if (!hit.source.fetch) throw new HttpError(409, 'sumber ini dikirim oleh agent di VPS')
    if (!(await this.enabled(hit.module.id))) throw new HttpError(403, 'modul dimatikan')
    await this.poll(hit.module, hit.source)
  }

  /**
   * One cron tick. It runs the single most overdue pulled source, which keeps each
   * invocation inside the Workers subrequest and CPU limits.
   */
  async tick() {
    const off = await this.disabled()
    let best: { module: Module; source: Source; late: number } | undefined
    const { results } = await this.db.prepare('SELECT source, tried_at FROM source_state').all<{ source: string; tried_at: number }>()
    const tried = new Map(results.map((r) => [r.source, r.tried_at]))
    for (const module of this.modules) {
      if (off.has(module.id)) continue
      for (const source of module.sources(this.env)) {
        if (!source.fetch) continue
        // 5 s of slack so a 1-minute source is not skipped by cron jitter.
        const late = this.now() - (tried.get(source.name) ?? 0) - source.interval + 5
        if (late >= 0 && (!best || late / source.interval > best.late)) best = { module, source, late: late / source.interval }
      }
    }
    // Pushed sources go stale on their own; re-check so a silent agent raises an item.
    for (const module of this.modules) {
      if (!off.has(module.id) && module.sources(this.env).some((s) => !s.fetch)) {
        const before = JSON.stringify(await this.open())
        await this.refresh(module)
        if (JSON.stringify(await this.open()) !== before) await this.changed()
      }
    }
    if (best) await this.poll(best.module, best.source)
  }
}
