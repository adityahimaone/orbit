// The notification center: what is open now (attention items) and what happened (notices),
// sorted into categories. A module picks its category; the shell needs no change for a new one.
import { openCount } from '../../web/src/counts.ts'
import type { Registry } from './registry.ts'
import { choice, type Setting } from './settings.ts'

export const CATEGORIES = ['security', 'system', 'email', 'data', 'agents'] as const
export type Category = (typeof CATEGORIES)[number]
export const KEEP_NOTICES = 30 * 86400
const LIST = 60

const onOff = (name: string) => choice(`notifications.bell.${name}`, { options: [true, false], default: true })
export const inBell = Object.fromEntries(CATEGORIES.map((c) => [c, onOff(c)])) as Record<Category, Setting<boolean>>
export const toTelegram = Object.fromEntries(CATEGORIES.map((c) => [c, onOff(`tg${c}`)])) as Record<Category, Setting<boolean>>
export const bellSettings: Setting[] = [...Object.values(inBell), ...Object.values(toTelegram)]

export const categoryOf = (reg: Registry, module: string): Category => reg.module(module)?.category ?? 'system'

export type Notice = { category: Category; module: string; level: 'danger' | 'warn' | 'info' | 'resolved'; code: string; params?: Record<string, string | number>; key: string; href: string }

/** The same key again raises the counter on one row and makes it unread. Never put secrets or mail text in here. */
export const noticeStmt = (db: D1Database, at: number, n: Notice) =>
  db.prepare(`INSERT INTO notices (at, category, module, level, code, params, key, href) VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT(key) DO UPDATE SET at=excluded.at, level=excluded.level, code=excluded.code, params=excluded.params, href=excluded.href, times=times+1, read_at=NULL`)
    .bind(at, n.category, n.module, n.level, n.code, JSON.stringify(n.params ?? {}), n.key, n.href)

type Row = { id: number; at: number; category: Category; module: string; level: string; code: string; params: string; times: number; href: string; read_at: number | null }

async function load(reg: Registry) {
  const [rows, mutes, seen] = await reg.db.batch<any>([
    reg.db.prepare('SELECT id, at, category, module, level, code, params, times, href, read_at FROM notices WHERE at >= ? ORDER BY at DESC, id DESC LIMIT 200').bind(reg.now() - KEEP_NOTICES),
    reg.db.prepare('SELECT module, code FROM notice_mutes'),
    reg.db.prepare("SELECT value FROM meta WHERE key = 'bell_seen'"),
  ])
  const shown = new Set<Category>()
  for (const c of CATEGORIES) if (await reg.setting(inBell[c])) shown.add(c)
  const muted = new Set((mutes.results as { module: string; code: string }[]).map((m) => `${m.module}/${m.code}`))
  const since = Number(seen.results[0]?.value ?? 0)
  const at = new Map((await reg.db.prepare('SELECT key, first_seen FROM attention WHERE resolved_at IS NULL').all<{ key: string; first_seen: number }>()).results.map((r) => [r.key, r.first_seen]))
  const open = (await reg.open())
    .map((i) => ({ ...i, category: categoryOf(reg, i.module), at: at.get(i.key) ?? 0, unread: (at.get(i.key) ?? 0) > since }))
    .filter((i) => shown.has(i.category) && !muted.has(`${i.module}/${i.code}`))
  const notices = (rows.results as Row[])
    .filter((n) => shown.has(n.category) && !muted.has(`${n.module}/${n.code}`))
    .map(({ read_at, params, ...n }) => ({ ...n, params: JSON.parse(params) as Record<string, string | number>, unread: read_at === null }))
  return { open, notices, muted: [...muted], actionable: openCount(open), unread: open.filter((i) => i.unread).length + notices.filter((n) => n.unread).length }
}

export async function readNotices(reg: Registry) {
  const d = await load(reg)
  return { ...d, notices: d.notices.slice(0, LIST) }
}
/** What the bell shows: actionable items as the panel lists them, and what is unread. */
export async function unreadCount(reg: Registry) {
  const { actionable, unread } = await load(reg)
  return { unread, actionable }
}

/** One notice, or all of them and everything open up to now. */
export async function markRead(reg: Registry, id?: number) {
  if (id) await reg.db.prepare('UPDATE notices SET read_at = ? WHERE id = ?').bind(reg.now(), id).run()
  else {
    await reg.db.batch([
      reg.db.prepare('UPDATE notices SET read_at = ? WHERE read_at IS NULL').bind(reg.now()),
      reg.db.prepare("INSERT INTO meta VALUES ('bell_seen', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(reg.now()),
    ])
  }
}

export const mute = (reg: Registry, module: string, code: string, on: boolean) =>
  (on ? reg.db.prepare('INSERT INTO notice_mutes VALUES (?,?) ON CONFLICT DO NOTHING') : reg.db.prepare('DELETE FROM notice_mutes WHERE module = ? AND code = ?')).bind(module, code).run()
