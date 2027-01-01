// Cut-off: an outside service that keeps failing is left alone for a while, so that one broken
// key or one outage does not slow or break the parts of Orbit that have nothing to do with it.
// It belongs to the service and not to a module, because several modules may call the same one.
import { insertEvent } from './events.ts'
import { noticeStmt } from './notices.ts'

export type Reason = 'auth' | 'rate' | 'down' | 'owner'
export type Upstream = { id: string; cut: boolean; reason: Reason | ''; since: number; retry_at: number | null; by_owner: boolean; failures: number }
type Row = { id: string; cut: number; failures: number; level: number; reason: Reason | ''; since: number; retry_at: number | null; by_owner: number }

const FAILURES = 3
const BACKOFF = [300, 900, 3600, 21600]

/** Why a tool of a service failed. A tool often says "too many requests" only in its text. */
export function why(out: { error: string } | { isError?: boolean; content: unknown[] }): { code: string; reason: 'auth' | 'rate' | 'down' } {
  const code = 'error' in out ? out.error : 'tool_error'
  const said = 'error' in out ? code : `${code} ${String((out.content[0] as { text?: unknown } | undefined)?.text ?? '').slice(0, 500)}`
  return { code, reason: /429|rate.?limit|too many requests|quota/i.test(said) ? 'rate' : /sign.?in|unauthorized|invalid_grant|\b401\b/i.test(said) ? 'auth' : 'down' }
}

export class CutOff extends Error {
  constructor(readonly upstream: string, readonly reason: Reason | '') { super(`cut_off ${upstream}`) }
}

export class Upstreams {
  private loaded?: Promise<Map<string, Row>>
  /** One failure per service and invocation: eight calls in one run are one bad sign, not eight. */
  private counted = new Set<string>()

  constructor(private db: D1Database, private now: () => number) {}

  private rows() {
    return (this.loaded ??= this.db.prepare('SELECT * FROM upstreams').all<Row>().then(({ results }) => new Map(results.map((r) => [r.id, r]))))
  }

  /** Throws while the service is cut off. Once the wait is over, calls go through again as a trial. */
  async check(id: string) {
    const r = (await this.rows()).get(id)
    if (r?.cut && (r.retry_at === null || r.retry_at > this.now())) throw new CutOff(id, r.reason)
  }

  async ok(id: string) {
    const rows = await this.rows()
    const r = rows.get(id)
    if (!r || r.by_owner) return
    rows.delete(id)
    const stmts = [this.db.prepare('DELETE FROM upstreams WHERE id = ? AND by_owner = 0').bind(id)]
    if (r.cut) stmts.push(this.event('upstream.restored', id, 'info', {}), this.notice('upstream_restored', id, 'info'))
    await this.db.batch(stmts)
  }

  /** `wait`: seconds the service asked for. */
  async failed(id: string, reason: 'auth' | 'rate' | 'down', wait?: number) {
    if (this.counted.has(id)) return
    this.counted.add(id)
    const rows = await this.rows()
    const old = rows.get(id)
    if (old?.by_owner) return
    const now = this.now()
    const failures = (old?.failures ?? 0) + 1
    // A trial that fails goes straight back.
    const cut = reason !== 'down' || !!old?.cut || failures >= FAILURES
    const level = old?.cut ? Math.min(old.level + 1, BACKOFF.length - 1) : 0
    const retry = !cut || reason === 'auth' ? null : now + (reason === 'rate' ? Math.min(BACKOFF.at(-1)!, Math.max(60, wait ?? BACKOFF[level])) : BACKOFF[level])
    const next: Row = { id, cut: cut ? 1 : 0, failures, level, reason: cut ? reason : '', since: old?.cut ? old.since : cut ? now : 0, retry_at: retry, by_owner: 0 }
    rows.set(id, next)
    const stmts = [this.put(next)]
    if (cut && !old?.cut) stmts.push(this.event('upstream.cut', id, 'error', { reason }), this.notice('upstream_cut', id, 'danger'))
    await this.db.batch(stmts)
  }

  /** Runs one request and learns from the answer. A refusal that is about one thing (403, 404) says nothing about the service. */
  async run(id: string, request: () => Promise<Response>): Promise<Response> {
    await this.check(id)
    let res: Response
    try {
      res = await request()
    } catch (e) {
      await this.failed(id, 'down')
      throw e
    }
    const limited = res.status === 429 || (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0')
    if (res.status === 401) await this.failed(id, 'auth')
    else if (limited) await this.failed(id, 'rate', Number(res.headers.get('retry-after')) || undefined)
    else if (res.status >= 500) await this.failed(id, 'down')
    else if (res.status < 400) await this.ok(id)
    return res
  }

  /** The owner's own switch. Only the owner undoes it. */
  async cut(id: string) {
    const row: Row = { id, cut: 1, failures: 0, level: 0, reason: 'owner', since: this.now(), retry_at: null, by_owner: 1 }
    ;(await this.rows()).set(id, row)
    await this.db.batch([this.put(row), this.event('upstream.cut', id, 'warn', { reason: 'owner' })])
  }

  /** Forgets what happened, so the next run calls the service again. */
  async reset(id: string) {
    ;(await this.rows()).delete(id)
    await this.db.batch([this.db.prepare('DELETE FROM upstreams WHERE id = ?').bind(id), this.event('upstream.restored', id, 'info', {})])
  }

  async list(): Promise<Upstream[]> {
    return [...(await this.rows()).values()].map(({ level: _, cut, by_owner, ...r }) => ({ ...r, cut: !!cut, by_owner: !!by_owner }))
  }

  private put(r: Row) {
    return this.db.prepare(`INSERT INTO upstreams VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET cut=excluded.cut,
      failures=excluded.failures, level=excluded.level, reason=excluded.reason, since=excluded.since, retry_at=excluded.retry_at, by_owner=excluded.by_owner`)
      .bind(r.id, r.cut, r.failures, r.level, r.reason, r.since, r.retry_at, r.by_owner)
  }

  /** Only what Orbit did on its own: the owner knows about their own switch. */
  private notice(code: string, id: string, level: 'danger' | 'info') {
    return noticeStmt(this.db, this.now(), { category: 'system', module: 'core', level, code, params: { name: id }, key: `upstream:${id}`, href: '/settings/data/sources' })
  }

  private event(action: string, target: string, level: 'info' | 'warn' | 'error', params: Record<string, unknown>) {
    return insertEvent(this.db, this.now(), { kind: 'sync', module: 'core', source: target, actor: 'system', action, level, status: level === 'info' ? 'ok' : 'error', target, params })
  }
}

/** The services whose calls can be cut off, and when Orbit has a key for them. */
export const known = (env: object) => {
  const e = env as Record<string, unknown>
  return ([['cf-api', e.ORBIT_CF_TOKEN], ['cf-graphql', e.ORBIT_CF_ANALYTICS_TOKEN], ['github', e.ORBIT_GITHUB_TOKEN], ['typesafe', e.ORBIT_JEV_KEY], ['turso', e.ORBIT_TURSO_TOKEN]] as const)
    .filter(([, key]) => !!key).map(([id]) => id)
}

/** Which of them a module's own request goes to. */
export function upstreamOf(url: string) {
  const { hostname, pathname } = new URL(url)
  if (hostname === 'api.cloudflare.com') return pathname.endsWith('/graphql') ? 'cf-graphql' : 'cf-api'
  return ({ 'api.github.com': 'github', 'api.turso.tech': 'turso', 'api.typesafe.ai': 'typesafe' } as Record<string, string>)[hostname]
}
