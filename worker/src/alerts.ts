// Telegram messages for attention items. One message per run however many things broke, one
// more when they are resolved, and nothing about a problem that was only hidden from view.
import en from '../../web/src/i18n/en.ts'
import id from '../../web/src/i18n/id.ts'
import { demoMode, type Env } from './env.ts'
import { insertEvent } from './events.ts'
import type { Registry } from './registry.ts'
import { HttpError } from './util.ts'

type Severity = 'danger' | 'warn'
export type Config = { enabled: boolean; quiet: boolean; quiet_from: number; quiet_to: number }
type Problem = { key: string; module: string; severity: Severity; code: string; params: string; detail: string; first_seen: number; snoozed: number }
type Sent = { key: string; module: string; severity: Severity; code: string; params: string; opened_at: number }
type Lang = 'en' | 'id'

const TIMEOUT = 10_000
/** A warning has to last this long, so a short dip or a late agent sends nothing. */
const SETTLE = 300
const MAX_LINES = 15
const WIB = 7 * 3600

const words = {
  en: { titles: en.attention as Record<string, string>, resolved: 'Resolved', since: 'since', after: 'after', more: 'more in Orbit', min: 'min', h: 'h', test: 'Test message from Orbit. Alerts will arrive here.' },
  id: { titles: id.attention as Record<string, string>, resolved: 'Selesai', since: 'sejak', after: 'setelah', more: 'lagi di Orbit', min: 'mnt', h: 'jam', test: 'Pesan tes dari Orbit. Peringatan akan masuk ke sini.' },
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

export const quietNow = (c: Config, now: number) => {
  const hour = Math.floor(((now + WIB) % 86400) / 3600)
  return c.quiet && (c.quiet_from < c.quiet_to ? hour >= c.quiet_from && hour < c.quiet_to : hour >= c.quiet_from || hour < c.quiet_to)
}

const clock = (at: number, now: number) => {
  const iso = new Date((at + WIB) * 1000).toISOString()
  return now - at < 86400 / 2 ? iso.slice(11, 16) : `${iso.slice(0, 10)} ${iso.slice(11, 16)}`
}

export function title(lang: Lang, code: string, params: string) {
  const p = JSON.parse(params) as Record<string, string | number>
  const t = words[lang].titles
  const text = t[code] ?? t[`${code}_${p.count === 1 ? 'one' : 'other'}`] ?? code
  return text.replace(/\{\{(\w+)\}\}/g, (_, k) => String(p[k] ?? '').slice(0, 80))
}

function compose(lang: Lang, origin: string, opened: Problem[], resolved: Sent[], now: number) {
  const w = words[lang]
  const lasted = (s: number) => (s < 3600 ? `${Math.max(1, Math.round(s / 60))} ${w.min}` : `${Math.floor(s / 3600)} ${w.h} ${Math.round((s % 3600) / 60)} ${w.min}`)
  const lines = [
    ...opened.map((p) => {
      // A redirect address may carry tokens in its query.
      const detail = p.detail.replace(/[?#]\S*/g, '').slice(0, 80)
      return `${p.severity === 'danger' ? '🔴' : '🟡'} ${title(lang, p.code, p.params)}\n${detail ? `${detail}, ` : ''}${w.since} ${clock(p.first_seen, now)} WIB`
    }),
    ...resolved.map((r) => `🟢 ${w.resolved}: ${title(lang, r.code, r.params)}\n${w.after} ${lasted(now - r.opened_at)}`),
  ]
  const rest = lines.length - MAX_LINES
  return [...lines.slice(0, MAX_LINES), ...(rest > 0 ? [`+${rest} ${w.more}`] : []), `${origin}/apps`].join('\n\n')
}

const configSQL = 'SELECT * FROM alert_config WHERE id = 1'
const langSQL = "SELECT value FROM prefs WHERE key = 'lang'"
const toLang = (v?: unknown): Lang => (v === 'id' ? 'id' : 'en')

/** One run: finds what is new or resolved, sends it together, and remembers it only once Telegram took it. */
export async function dispatch(reg: Registry) {
  if (!configured(reg.env)) return
  const now = reg.now()
  const watched = reg.modules.filter((m) => m.settled)
  const [config, lang, off, sent, open] = await reg.db.batch<any>([
    reg.db.prepare(configSQL),
    reg.db.prepare(langSQL),
    reg.db.prepare('SELECT id FROM modules WHERE enabled = 0'),
    reg.db.prepare('SELECT * FROM alerts'),
    reg.db.prepare('SELECT key, module, severity, title AS code, params, detail, first_seen, COALESCE(snoozed_until, 0) > ? AS snoozed FROM attention WHERE resolved_at IS NULL ORDER BY severity, first_seen').bind(now),
  ])
  const c = config.results[0]
  if (!c?.enabled || c.retry_at > now) return
  const quiet = quietNow(c, now)
  const disabled = new Set(off.results.map((r) => r.id))
  const active = new Set(watched.filter((m) => !disabled.has(m.id)).map((m) => m.id))
  const known = new Map((sent.results as Sent[]).map((a) => [a.key, a]))
  const problems = (open.results as Problem[]).filter((p) => active.has(p.module))
  const still = new Set(problems.map((p) => p.key))

  // During quiet hours urgent ones arrive without a sound; the rest waits.
  const due = (s: Severity) => s === 'danger' || !quiet
  const opened = problems.filter((p) => !p.snoozed && known.get(p.key)?.severity !== p.severity && due(p.severity) && (p.severity === 'danger' || now - p.first_seen >= SETTLE))
  const resolved: Sent[] = []
  const drop: string[] = []
  for (const a of known.values()) {
    if (still.has(a.key)) continue
    if (!active.has(a.module)) { drop.push(a.key); continue }
    const verdict = await reg.module(a.module)!.settled!(reg, a.key)
    if (verdict === 'gone') drop.push(a.key)
    else if (verdict === 'ok' && due(a.severity)) resolved.push(a)
  }

  const stmts = drop.map((key) => reg.db.prepare('DELETE FROM alerts WHERE key = ?').bind(key))
  if (opened.length + resolved.length) {
    try {
      await send(reg, compose(toLang(lang.results[0]?.value), reg.env.ORBIT_ORIGIN!, opened, resolved, now), quiet)
      for (const p of opened) {
        stmts.push(reg.db.prepare(`INSERT INTO alerts VALUES (?,?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET severity = excluded.severity, code = excluded.code, params = excluded.params`)
          .bind(p.key, p.module, p.severity, p.code, p.params, p.first_seen))
      }
      for (const r of resolved) stmts.push(reg.db.prepare('DELETE FROM alerts WHERE key = ?').bind(r.key))
      stmts.push(...outcome(reg, 'cron', '', 0, c.error, { opened: opened.length, resolved: resolved.length }))
    } catch (e) {
      stmts.push(...outcome(reg, 'cron', e instanceof SendError ? e.message : 'failed', e instanceof SendError ? e.retryAfter : 0, c.error))
    }
  }
  if (stmts.length) await reg.db.batch(stmts)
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
  const c = await reg.db.prepare(configSQL).first<Config & { retry_at: number; error: string }>()
  const now = reg.now()
  if (!c?.enabled || c.retry_at > now) return
  const lang = toLang((await reg.db.prepare(langSQL).first<{ value: string }>())?.value)
  try {
    await send(reg, `🔵 ${title(lang, code, JSON.stringify(params))}\n${detail.slice(0, 200)}\n\n${reg.env.ORBIT_ORIGIN}${path}`, quietNow(c, now))
    await reg.db.batch(outcome(reg, 'agent', '', 0, c.error))
  } catch (e) {
    await reg.db.batch(outcome(reg, 'agent', e instanceof SendError ? e.message : 'failed', e instanceof SendError ? e.retryAfter : 0, c.error))
  }
}

export async function readConfig(reg: Registry) {
  const c = (await reg.db.prepare(configSQL).first<Record<string, any>>())!
  return { configured: configured(reg.env), enabled: !!c.enabled, quiet: !!c.quiet, quiet_from: c.quiet_from, quiet_to: c.quiet_to, sent_at: c.sent_at, error: c.error }
}

export async function writeConfig(reg: Registry, b: Record<string, unknown>) {
  const hour = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 23
  if (typeof b.enabled !== 'boolean' || typeof b.quiet !== 'boolean' || !hour(b.quiet_from) || !hour(b.quiet_to) || b.quiet_from === b.quiet_to) throw new HttpError(400, 'invalid_input')
  await reg.db.batch([
    reg.db.prepare('UPDATE alert_config SET enabled = ?, quiet = ?, quiet_from = ?, quiet_to = ? WHERE id = 1').bind(b.enabled ? 1 : 0, b.quiet ? 1 : 0, b.quiet_from, b.quiet_to),
    // Switched off means forgotten: switching on again reports what is broken then.
    ...(b.enabled ? [] : [reg.db.prepare('DELETE FROM alerts')]),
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
