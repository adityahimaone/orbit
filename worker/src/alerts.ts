// Telegram messages for attention items. One message per run however many things broke, one
// more when they are resolved, and nothing about a problem that was only hidden from view.
import en from '../../web/src/i18n/en.ts'
import id from '../../web/src/i18n/id.ts'
import { modulePath } from '../../web/src/paths.ts'
import { demoMode, type Env } from './env.ts'
import { insertEvent } from './events.ts'
import { bellSettings, categoryOf, toTelegram } from './notices.ts'
import type { Module, Registry } from './registry.ts'
import { choice, type Setting } from './settings.ts'
import { HttpError } from './util.ts'

type Severity = 'danger' | 'warn'
export type Quiet = { on: boolean; from: number; to: number }
type Problem = { key: string; module: string; severity: Severity; code: string; params: string; detail: string; first_seen: number; snoozed: number }
type Sent = { key: string; module: string; severity: Severity; code: string; params: string; opened_at: number }
type Lang = 'en' | 'id'

const TIMEOUT = 10_000
const MAX_LINES = 15
const WIB = 7 * 3600
const HOURS = Array.from({ length: 24 }, (_, h) => h)

const level = choice('notifications.send.level', { options: ['all', 'danger'], default: 'all' })
/** A warning has to last this long, so a short dip or a late agent sends nothing. */
export const wait = choice('notifications.send.wait', { options: [0, 300, 900, 1800, 3600], default: 300, unit: 'duration' })
const summary = choice('notifications.send.summary', { options: ['off', 6, 7, 8, 9, 12, 18, 21], default: 'off', unit: 'hour' })
export const snoozeFor = choice('notifications.send.snooze', { options: [4 * 3600, 86400, 3 * 86400, 7 * 86400], default: 86400, unit: 'duration' })
/** Hours are in WIB. */
const quietOn = choice('notifications.quiet.on', { options: [true, false], default: true })
const quietFrom = choice('notifications.quiet.from', { options: HOURS, default: 22, unit: 'hour' })
const quietTo = choice('notifications.quiet.to', { options: HOURS, default: 7, unit: 'hour' })
export const alertSettings: Setting[] = [level, wait, summary, snoozeFor, quietOn, quietFrom, quietTo, ...bellSettings]

/** Asking for approval already sent its own message at once. */
const TOLD = 'mcp_approval'

const words = {
  en: { titles: en.attention as Record<string, string>, resolved: 'Resolved', open: 'Open now', fine: 'Nothing needs attention.', since: 'since', after: 'after', more: 'more in Orbit', min: 'min', h: 'h', test: 'Test message from Orbit. Alerts will arrive here.' },
  id: { titles: id.attention as Record<string, string>, resolved: 'Selesai', open: 'Masih terbuka', fine: 'Tidak ada yang perlu perhatian.', since: 'sejak', after: 'setelah', more: 'lagi di Orbit', min: 'mnt', h: 'jam', test: 'Pesan tes dari Orbit. Peringatan akan masuk ke sini.' },
}

function secrets(env: Env) {
  const token = env.ORBIT_TELEGRAM_TOKEN?.trim() ?? ''
  const chat = env.ORBIT_TELEGRAM_CHAT?.trim() ?? ''
  return /^\d+:[\w-]{20,}$/.test(token) && /^(-?\d+|@\w+)$/.test(chat) ? { token, chat } : null
}
export const configured = (env: Env) => demoMode(env) || !!secrets(env)

class SendError extends Error {
  retryAfter: number
  constructor(message: string, retryAfter = 0) {
    super(message)
    this.retryAfter = retryAfter
  }
}

/** Errors never carry the address, because the bot token is part of it. */
async function send(reg: Registry, text: string, silent: boolean) {
  if (demoMode(reg.env)) return
  const s = secrets(reg.env)
  if (!s) throw new HttpError(409, 'telegram_not_configured')
  let res: Response
  let data: { ok?: boolean; description?: string; parameters?: { retry_after?: number } }
  try {
    res = await reg.deps.fetch(`https://api.telegram.org/bot${s.token}/sendMessage`, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT), headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: s.chat, text, disable_notification: silent, link_preview_options: { is_disabled: true } }),
    })
    data = (await res.json().catch(() => ({}))) ?? {}
  } catch {
    throw new SendError('no answer')
  }
  if (res.ok && data.ok) return
  const why = String(data.description ?? '').replaceAll(s.token, '***').slice(0, 150)
  throw new SendError(`HTTP ${res.status} ${why}`.trim(), Math.min(3600, Number(data.parameters?.retry_after) || 0))
}

export const hourOf = (now: number) => Math.floor(((now + WIB) % 86400) / 3600)

/** The same hour twice is no time at all. */
export const quietNow = ({ on, from, to }: Quiet, now: number) => {
  const hour = hourOf(now)
  return on && from !== to && (from < to ? hour >= from && hour < to : hour >= from || hour < to)
}
export const isQuiet = async (reg: Registry, now: number) =>
  quietNow({ on: await reg.setting(quietOn), from: await reg.setting(quietFrom), to: await reg.setting(quietTo) }, now)

const clock = (at: number, now: number) => {
  const iso = new Date((at + WIB) * 1000).toISOString()
  return now - at < 86400 / 2 ? iso.slice(11, 16) : `${iso.slice(0, 10)} ${iso.slice(11, 16)}`
}

export function title(lang: Lang, code: string, params: string) {
  const p = JSON.parse(params) as Record<string, string | number>
  const t = words[lang].titles
  // The browser writes these the same way, see attentionTitle.
  if (p.at) p.date = new Date(Date.parse(String(p.at)) + WIB * 1000).toISOString().slice(0, 10)
  if (code === 'cert_expiry' && Number(p.count) < 0) code = 'cert_expired'
  if (code === 'host_down' && p.status) code = 'host_error'
  const text = t[code] ?? t[`${code}_${p.count === 1 ? 'one' : 'other'}`] ?? code
  return text.replace(/\{\{(\w+)\}\}/g, (_, k) => String(p[k] ?? '').slice(0, 80))
}

/** Straight to the page when everything is about one module. */
const link = (origin: string, ids: string[]) => origin + (new Set(ids).size === 1 ? modulePath[ids[0]] ?? '/' : '/')

const trim = (lines: string[], more: string) => [...lines.slice(0, MAX_LINES), ...(lines.length > MAX_LINES ? [`+${lines.length - MAX_LINES} ${more}`] : [])]
const mark = (s: string) => (s === 'danger' ? '🔴' : '🟡')

function compose(lang: Lang, origin: string, opened: Problem[], resolved: Sent[], now: number) {
  const w = words[lang]
  const lasted = (s: number) => (s < 3600 ? `${Math.max(1, Math.round(s / 60))} ${w.min}` : `${Math.floor(s / 3600)} ${w.h} ${Math.round((s % 3600) / 60)} ${w.min}`)
  const lines = [
    ...opened.map((p) => {
      // A redirect address may carry tokens in its query.
      const detail = p.detail.replace(/[?#]\S*/g, '').slice(0, 80)
      return `${mark(p.severity)} ${title(lang, p.code, p.params)}\n${detail ? `${detail}, ` : ''}${w.since} ${clock(p.first_seen, now)} WIB`
    }),
    ...resolved.map((r) => `🟢 ${w.resolved}: ${title(lang, r.code, r.params)}\n${w.after} ${lasted(now - r.opened_at)}`),
  ]
  return [...trim(lines, w.more), link(origin, [...opened, ...resolved].map((x) => x.module))].join('\n\n')
}

/** Once a day, in the chosen hour: everything that is open, also from modules that send nothing on their own. */
async function daily(reg: Registry, lang: Lang, now: number, quiet: boolean) {
  const hour = await reg.setting(summary)
  if (hour === 'off' || hourOf(now) !== hour) return false
  const day = Math.floor((now + WIB) / 86400)
  if ((await reg.db.prepare("SELECT value FROM meta WHERE key = 'summary'").first<{ value: number }>())?.value === day) return false
  const w = words[lang]
  const items = await reg.open()
  const lines = items.map((i) => `${mark(i.severity)} ${title(lang, i.code, JSON.stringify(i.params))}`)
  await send(reg, lines.length
    ? [`📋 ${w.open}: ${lines.length}`, trim(lines, w.more).join('\n'), link(reg.env.ORBIT_ORIGIN!, items.map((i) => i.module))].join('\n\n')
    : `📋 ${w.fine}`, quiet)
  await reg.db.prepare("INSERT INTO meta VALUES ('summary', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(day).run()
  return true
}

/** The morning message of a module, once a day at its hour. */
async function briefings(reg: Registry, lang: Lang, now: number, quiet: boolean) {
  const day = Math.floor((now + WIB) / 86400)
  for (const m of reg.modules) {
    if (!m.briefing || (await reg.setting(m.briefing.at)) !== hourOf(now) || !(await reg.enabled(m.id))) continue
    const key = `briefing:${m.id}`
    if ((await reg.db.prepare('SELECT value FROM meta WHERE key = ?').bind(key).first<{ value: number }>())?.value === day) continue
    // Some have nothing to say today.
    const text = await m.briefing.text(reg, lang)
    if (text) await send(reg, text, quiet)
    await reg.db.prepare('INSERT INTO meta VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(key, day).run()
  }
}

const configSQL = 'SELECT * FROM alert_config WHERE id = 1'
const langSQL = "SELECT value FROM prefs WHERE key = 'lang'"
const toLang = (v?: unknown): Lang => (v === 'id' ? 'id' : 'en')
export const language = async (reg: Registry) => toLang((await reg.db.prepare(langSQL).first<{ value: string }>())?.value)

/** One run: finds what is new or resolved, sends it together, and remembers it only once Telegram took it. */
export async function dispatch(reg: Registry) {
  if (!configured(reg.env)) return
  const now = reg.now()
  const watched: Module[] = []
  for (const m of reg.modules) if (reg.sending.has(m.id) && (await reg.setting(reg.sending.get(m.id)!)) && (await reg.setting(toTelegram[categoryOf(reg, m.id)]))) watched.push(m)
  const [config, lang, off, sent, open] = await reg.db.batch<any>([
    reg.db.prepare(configSQL),
    reg.db.prepare(langSQL),
    reg.db.prepare('SELECT id FROM modules WHERE enabled = 0'),
    reg.db.prepare('SELECT * FROM alerts'),
    reg.db.prepare('SELECT key, module, severity, title AS code, params, detail, first_seen, COALESCE(snoozed_until, 0) > ? AS snoozed FROM attention WHERE resolved_at IS NULL AND title <> ? ORDER BY severity, first_seen').bind(now, TOLD),
  ])
  const c = config.results[0]
  if (!c?.enabled || c.retry_at > now) return
  const quiet = await isQuiet(reg, now)
  const urgentOnly = (await reg.setting(level)) === 'danger'
  const settle = await reg.setting(wait)
  const disabled = new Set(off.results.map((r) => r.id))
  const active = new Set(watched.filter((m) => !disabled.has(m.id)).map((m) => m.id))
  const known = new Map((sent.results as Sent[]).map((a) => [a.key, a]))
  const problems = (open.results as Problem[]).filter((p) => active.has(p.module))
  const still = new Set(problems.map((p) => p.key))

  // During quiet hours urgent ones arrive without a sound; the rest waits.
  const due = (s: Severity) => s === 'danger' || !quiet
  const opened = problems.filter((p) => !p.snoozed && known.get(p.key)?.severity !== p.severity && due(p.severity) && (p.severity === 'danger' || (!urgentOnly && now - p.first_seen >= settle)))
  const resolved: Sent[] = []
  const drop: string[] = []
  for (const a of known.values()) {
    if (still.has(a.key)) continue
    if (!active.has(a.module)) { drop.push(a.key); continue }
    const verdict = await reg.module(a.module)!.settled!(reg, a.key)
    if (verdict === 'gone') drop.push(a.key)
    else if (verdict === 'ok' && due(a.severity)) resolved.push(a)
  }

  const language = toLang(lang.results[0]?.value)
  const stmts = drop.map((key) => reg.db.prepare('DELETE FROM alerts WHERE key = ?').bind(key))
  if (opened.length + resolved.length) {
    try {
      await send(reg, compose(language, reg.env.ORBIT_ORIGIN!, opened, resolved, now), quiet)
      for (const p of opened) {
        stmts.push(reg.db.prepare(`INSERT INTO alerts VALUES (?,?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET severity = excluded.severity, code = excluded.code, params = excluded.params`)
          .bind(p.key, p.module, p.severity, p.code, p.params, p.first_seen))
      }
      for (const r of resolved) stmts.push(reg.db.prepare('DELETE FROM alerts WHERE key = ?').bind(r.key))
      stmts.push(...outcome(reg, 'cron', '', 0, c.error, { opened: opened.length, resolved: resolved.length }))
    } catch (e) {
      stmts.push(...outcome(reg, 'cron', e instanceof SendError ? e.message : 'failed', e instanceof SendError ? e.retryAfter : 0, c.error))
      await reg.db.batch(stmts)
      return
    }
  }
  if (stmts.length) await reg.db.batch(stmts)
  try {
    await briefings(reg, language, now, quiet)
    if (await daily(reg, language, now, quiet)) await reg.db.batch(outcome(reg, 'cron', '', 0, c.error, { summary: 1 }))
  } catch (e) {
    await reg.db.batch(outcome(reg, 'cron', e instanceof SendError ? e.message : 'failed', e instanceof SendError ? e.retryAfter : 0, c.error))
  }
}

/** The same failure every minute is logged once. */
function outcome(reg: Registry, actor: 'agent' | 'cron' | 'user', error: string, retryAfter: number, before: string, params: Record<string, unknown> = {}) {
  const now = reg.now()
  const out = [error
    ? reg.db.prepare('UPDATE alert_config SET error = ?, retry_at = ? WHERE id = 1').bind(error, now + retryAfter)
    : reg.db.prepare("UPDATE alert_config SET error = '', retry_at = 0, sent_at = ? WHERE id = 1").bind(now)]
  if (!error) out.push(insertEvent(reg.db, now, { kind: 'alert', module: '', actor, action: 'alert.sent', level: 'info', status: 'ok', target: 'telegram', params }))
  else if (error !== before || actor === 'user') out.push(insertEvent(reg.db, now, { kind: 'alert', module: '', actor, action: 'alert.failed', level: 'error', status: 'error', target: 'telegram', params: { error } }))
  return out
}

/** One message right away, for something that can not wait for the next run. The caller goes on when it fails. */
export async function notify(reg: Registry, code: string, params: Record<string, string | number>, detail: string, path: string) {
  if (!configured(reg.env)) return
  const c = await reg.db.prepare(configSQL).first<{ enabled: number; retry_at: number; error: string }>()
  const now = reg.now()
  if (!c?.enabled || c.retry_at > now) return
  const lang = toLang((await reg.db.prepare(langSQL).first<{ value: string }>())?.value)
  try {
    await send(reg, `🔵 ${title(lang, code, JSON.stringify(params))}\n${detail.slice(0, 200)}\n\n${reg.env.ORBIT_ORIGIN}${path}`, await isQuiet(reg, now))
    await reg.db.batch(outcome(reg, 'agent', '', 0, c.error))
  } catch (e) {
    await reg.db.batch(outcome(reg, 'agent', e instanceof SendError ? e.message : 'failed', e instanceof SendError ? e.retryAfter : 0, c.error))
  }
}

export async function readConfig(reg: Registry) {
  const c = (await reg.db.prepare(configSQL).first<Record<string, any>>())!
  return { configured: configured(reg.env), enabled: !!c.enabled, sent_at: c.sent_at, error: c.error }
}

export async function writeConfig(reg: Registry, enabled: boolean) {
  await reg.db.batch([
    reg.db.prepare('UPDATE alert_config SET enabled = ? WHERE id = 1').bind(enabled ? 1 : 0),
    // Switched off means forgotten: switching on again reports what is broken then.
    ...(enabled ? [] : [reg.db.prepare('DELETE FROM alerts')]),
  ])
}

export async function sendTest(reg: Registry) {
  if (!configured(reg.env)) throw new HttpError(409, 'telegram_not_configured')
  const lang = toLang((await reg.db.prepare(langSQL).first<{ value: string }>())?.value)
  try {
    await send(reg, words[lang].test, false)
  } catch (e) {
    await reg.db.batch(outcome(reg, 'user', e instanceof SendError ? e.message : 'failed', e instanceof SendError ? e.retryAfter : 0, ''))
    throw new HttpError(502, 'telegram_failed')
  }
  await reg.db.batch(outcome(reg, 'user', '', 0, '', { test: true }))
}
