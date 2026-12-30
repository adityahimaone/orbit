// The operational log next to the audit chain: source syncs, attention changes, DNS
// changes. It is not hash-chained; user actions stay in the audit log.
import { choice } from './settings.ts'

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

/** Shorter deletes entries for good, so an open screen is not enough to clear the log. */
export const keepEvents = choice('data.retention.events', { options: [7 * 86400, 14 * 86400, 30 * 86400, 90 * 86400], default: 30 * 86400, unit: 'duration', safer: 'last' })
export const keepRuns = choice('data.retention.runs', { options: [7 * 86400, 30 * 86400, 90 * 86400, 365 * 86400], default: 90 * 86400, unit: 'duration', safer: 'last' })

export const insertEvent = (db: D1Database, at: number, e: Event) =>
  db.prepare('INSERT INTO events (at, kind, module, source, actor, action, level, status, target, params) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .bind(at, e.kind, e.module, e.source ?? '', e.actor, e.action, e.level, e.status, e.target ?? '', JSON.stringify(e.params ?? {}))
