import { type Deps, seconds } from './env.ts'
import { choice, type Setting, type Settings } from './settings.ts'
import { sha256, token } from './util.ts'

/** Time without input before the lock. There is no "never": Orbit can approve what agents do. */
export const idle = choice('security.lock.idle', { options: [60, 300, 900, 1800, 3600], default: 900, unit: 'duration', safer: 'first' })
/** Time without a visible tab before the lock. */
export const away = choice('security.lock.away', { options: [0, 60, 300, 'off'], default: 'off', unit: 'duration', safer: 'first' })
/** A shorter time also ends sessions that are open now. A longer one starts at the next login. */
export const length = choice('security.lock.length', { options: [4 * 3600, 12 * 3600, 24 * 3600], default: 12 * 3600, unit: 'duration', safer: 'first' })
/** How long after a passkey login account changes are allowed. A PIN unlock does not renew it. */
export const recent = choice('security.lock.recent', { options: [60, 300, 900], default: 300, unit: 'duration', safer: 'first' })

export const sessionSettings: Setting[] = [idle, away, length, recent]

/** A visible tab reports every 15 s. It may miss two reports before it counts as gone. */
const REPORT_GAP = 45

export type SessionState = 'ok' | 'locked' | 'none'

export class Sessions {
  constructor(private db: D1Database, private deps: Deps, private settings: Settings) {}

  async create(agent: string) {
    const t = token()
    const now = seconds(this.deps)
    const life = await this.settings.get(length)
    await this.db.batch([
      this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now),
      this.db.prepare('INSERT INTO sessions (token_hash, created_at, expires_at, last_seen_at, visible_at, agent) VALUES (?,?,?,?,?,?)').bind(sha256(t), now, now + life, now, now, agent.slice(0, 200)),
    ])
    return t
  }

  async state(t: string): Promise<SessionState> {
    if (!t) return 'none'
    const [r, idleFor, awayFor, life] = await Promise.all([
      this.db.prepare('SELECT created_at, expires_at, last_seen_at, visible_at FROM sessions WHERE token_hash = ?').bind(sha256(t)).first<{ created_at: number; expires_at: number; last_seen_at: number; visible_at: number }>(),
      this.settings.get(idle), this.settings.get(away), this.settings.get(length),
    ])
    const now = seconds(this.deps)
    if (!r || now >= Math.min(r.expires_at, r.created_at + life)) return 'none'
    if (now - r.last_seen_at >= idleFor) return 'locked'
    return awayFor !== 'off' && now - r.visible_at >= Math.max(awayFor, REPORT_GAP) ? 'locked' : 'ok'
  }

  /** Marks real user activity, and unlocks after a verified PIN. */
  touch(t: string) {
    return this.db.prepare('UPDATE sessions SET last_seen_at = ?1, visible_at = ?1 WHERE token_hash = ?2').bind(seconds(this.deps), sha256(t)).run()
  }

  /** A tab that can be seen asked for changes. It says nothing about input, so it does not hold back the idle lock. */
  async visible(t: string) {
    if ((await this.settings.get(away)) === 'off') return
    await this.db.prepare('UPDATE sessions SET visible_at = ? WHERE token_hash = ?').bind(seconds(this.deps), sha256(t)).run()
  }

  /** Before settings change: what is locked or over by the old values stays so under the new ones. */
  async settle() {
    const [idleFor, awayFor, life] = await Promise.all([this.settings.get(idle), this.settings.get(away), this.settings.get(length)])
    const now = seconds(this.deps)
    await this.db.batch([
      this.db.prepare('DELETE FROM sessions WHERE MIN(expires_at, created_at + ?) <= ?').bind(life, now),
      this.db.prepare('UPDATE sessions SET last_seen_at = 0 WHERE last_seen_at <= ?').bind(now - idleFor),
      // Reports are only kept while the away lock is on, so every session starts counting now.
      awayFor === 'off'
        ? this.db.prepare('UPDATE sessions SET visible_at = ?').bind(now)
        : this.db.prepare('UPDATE sessions SET last_seen_at = 0 WHERE visible_at <= ?').bind(now - Math.max(awayFor, REPORT_GAP)),
    ])
  }

  lock(t: string) {
    return this.db.prepare('UPDATE sessions SET last_seen_at = 0 WHERE token_hash = ?').bind(sha256(t)).run()
  }

  delete(t: string) {
    return this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(sha256(t)).run()
  }

  async fresh(t: string) {
    const window = await this.settings.get(recent)
    const r = await this.db.prepare('SELECT created_at FROM sessions WHERE token_hash = ?').bind(sha256(t)).first<{ created_at: number }>()
    return !!r && seconds(this.deps) - r.created_at < window
  }

  async list(current: string) {
    const life = await this.settings.get(length)
    const { results } = await this.db.prepare('SELECT token_hash, agent, created_at, last_seen_at, MIN(expires_at, created_at + ?1) AS expires_at FROM sessions WHERE MIN(expires_at, created_at + ?1) > ?2 ORDER BY last_seen_at DESC').bind(life, seconds(this.deps)).all<Record<string, unknown>>()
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
