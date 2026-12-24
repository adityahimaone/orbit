// The operational log next to the audit chain: source syncs, attention changes, DNS
// changes. It is not hash-chained; user actions stay in the audit log.
export type Actor = 'cron' | 'agent' | 'user' | 'system'

export type Event = {
  kind: 'sync' | 'attention' | 'dns' | 'alert'
  module: string
  source?: string
  actor: Actor
  action: string
  level: 'info' | 'warn' | 'error'
  status: 'ok' | 'error' | 'open' | 'resolved' | 'snoozed'
  target?: string
  params?: Record<string, unknown>
}

export const KEEP_EVENTS = 30 * 86400

export const insertEvent = (db: D1Database, at: number, e: Event) =>
  db.prepare('INSERT INTO events (at, kind, module, source, actor, action, level, status, target, params) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .bind(at, e.kind, e.module, e.source ?? '', e.actor, e.action, e.level, e.status, e.target ?? '', JSON.stringify(e.params ?? {}))
