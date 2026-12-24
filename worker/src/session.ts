import { type Deps, seconds } from './env.ts'
import { sha256, token } from './util.ts'

export const LIFETIME = 12 * 3600
export const IDLE = 15 * 60
/** How long after a passkey login account changes are allowed. A PIN unlock does not renew it. */
export const FRESH = 5 * 60

export type SessionState = 'ok' | 'locked' | 'none'

export class Sessions {
  constructor(private db: D1Database, private deps: Deps) {}

  async create(agent: string) {
    const t = token()
    const now = seconds(this.deps)
    await this.db.batch([
      this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now),
      this.db.prepare('INSERT INTO sessions (token_hash, created_at, expires_at, last_seen_at, agent) VALUES (?,?,?,?,?)').bind(sha256(t), now, now + LIFETIME, now, agent.slice(0, 200)),
    ])
    return t
  }

  async state(t: string): Promise<SessionState> {
    if (!t) return 'none'
    const r = await this.db.prepare('SELECT expires_at, last_seen_at FROM sessions WHERE token_hash = ?').bind(sha256(t)).first<{ expires_at: number; last_seen_at: number }>()
    const now = seconds(this.deps)
    if (!r || now >= r.expires_at) return 'none'
    return now - r.last_seen_at >= IDLE ? 'locked' : 'ok'
  }

  /** Marks real user activity, and unlocks after a verified PIN. */
  touch(t: string) {
    return this.db.prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?').bind(seconds(this.deps), sha256(t)).run()
  }

  lock(t: string) {
    return this.db.prepare('UPDATE sessions SET last_seen_at = 0 WHERE token_hash = ?').bind(sha256(t)).run()
  }

  delete(t: string) {
    return this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(sha256(t)).run()
  }

  async fresh(t: string) {
    const r = await this.db.prepare('SELECT created_at FROM sessions WHERE token_hash = ?').bind(sha256(t)).first<{ created_at: number }>()
    return !!r && seconds(this.deps) - r.created_at < FRESH
  }

  async list(current: string) {
    const { results } = await this.db.prepare('SELECT token_hash, agent, created_at, last_seen_at, expires_at FROM sessions WHERE expires_at > ? ORDER BY last_seen_at DESC').bind(seconds(this.deps)).all<Record<string, unknown>>()
    const mine = sha256(current)
    return results.map(({ token_hash, ...r }) => ({ id: (token_hash as string).slice(0, 16), current: token_hash === mine, ...r }))
  }

  async revoke(id: string) {
    const r = await this.db.prepare('DELETE FROM sessions WHERE substr(token_hash, 1, 16) = ?').bind(id).run()
    return r.meta.changes > 0
  }

  revokeOthers(current: string) {
    return this.db.prepare('DELETE FROM sessions WHERE token_hash <> ?').bind(sha256(current)).run()
  }
}
