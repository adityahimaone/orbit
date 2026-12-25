// The Today page: what to do next, a plan that fits the day, and what changed. It reads what
// the other modules already stored, so opening it asks no outside service, and ranks it with
// the rules in today-engine.ts. No model is involved unless the owner presses "Ask Jev".
import { itemPath } from '../../../web/src/paths.ts'
import type { Change, Done, Effect, Item, Kind, Rule, Suggestion, Today, CalendarState } from '../../../web/src/today.ts'
import { title as attentionWords } from '../alerts.ts'
import { appOf } from '../catalogue.ts'
import { demoMode, type Env } from '../env.ts'
import { askJev, hasKey as hasJev, sure } from '../jev.ts'
import type { Module, Read, Registry, Source, Write } from '../registry.ts'
import { ruleQuery, type Rule as ToolRules } from '../rules.ts'
import { choice } from '../settings.ts'
import { addDays, type Busy, type Candidate, CLOSE, dayOf, estimate, HABIT_DAYS, habits, midnight, phaseOf, plan, rank } from '../today-engine.ts'
import { CutOff } from '../upstreams.ts'
import { body, HttpError, json, sha256 } from '../util.ts'
import { seal, type Sealed, unseal } from '../vault.ts'
import { createCard, OWNER } from './kanban.ts'
import { runTool, type ToolRow, verdict } from './tools.ts'
import words from '../../../web/src/i18n/today.en.ts'
import kata from '../../../web/src/i18n/today.id.ts'

const startHour = choice('modules.today.start', { options: [6, 7, 8, 9, 10], default: 9, unit: 'hour' })
const endHour = choice('modules.today.end', { options: [16, 17, 18, 19, 20, 22], default: 18, unit: 'hour' })
const cardMinutes = choice('modules.today.minutes', { options: [30, 60, 90, 120], default: 60, unit: 'count' })
const useJev = choice('modules.today.jev', { options: [true, false], default: false, safer: 'last' })
const morning = choice('modules.today.morning', { options: ['off', 6, 7, 8, 9], default: 'off', unit: 'hour' })

const CALENDAR_EVERY = 900
const CALENDAR_OLD = 3600
const TOOL = 'list_events'
const PLACE = 'calendar://store'
const BOUND = 'today:calendar'
const KEEP = 60 * 86400
/** A visit is over after this much quiet; the next one shows what happened in between. */
const VISIT = 1800
const WIB = '+07:00'

type CardRow = { id: string; board_id: string; board: string; title: string; status: string; priority: number; due: string; labels: string; updated_at: number }
type MailRow = Sealed & { account: string; thread: string; at: number; level: 'urgent' | 'important'; unread: number }
type Mark = { day: string; key: string; action: string; pattern: string; words: string; until: number; at: number }
type RuleRow = { id: number; pattern: string; effect: Effect; state: string; words: string }
type Words = { kind: Kind; code?: string; params?: Record<string, string | number>; label: string }

const calendarRow = (reg: Registry) => reg.db.prepare('SELECT t.connection, c.name, c.enabled FROM today_calendar t JOIN connections c ON c.id = t.connection').first<{ connection: string; name: string; enabled: number }>()

// ---- Calendar ----

type GoogleTime = { date?: string; dateTime?: string }
type GoogleEvent = { summary?: string; status?: string; start?: GoogleTime; end?: GoogleTime; availability?: string; transparency?: string; attendees?: { self?: boolean; responseStatus?: string }[] }

const moment = (t: GoogleTime | undefined) => {
  if (t?.date) return Date.parse(`${t.date}T00:00:00${WIB}`) / 1000
  const v = t?.dateTime ?? ''
  return Math.floor(Date.parse(/(Z|[+-]\d\d:?\d\d)$/.test(v) ? v : v + WIB) / 1000)
}

/** Only what takes time: cancelled, declined and "free" entries do not. */
export function busyFrom(events: GoogleEvent[]): Busy[] {
  return events.flatMap((e) => {
    const from = moment(e.start), to = moment(e.end)
    if (e.status === 'cancelled' || e.availability === 'AVAILABILITY_FREE' || e.transparency === 'transparent' || e.attendees?.some((a) => a.self && a.responseStatus === 'declined') || !from || !to || to <= from) return []
    return [{ from, to, title: String(e.summary ?? '').slice(0, 200), allDay: !!e.start?.date }]
  })
}

const demoEvents = (day: string): GoogleEvent[] => [
  { summary: 'Standup', start: { dateTime: `${day}T10:00:00${WIB}` }, end: { dateTime: `${day}T10:30:00${WIB}` } },
  { summary: 'Design review', start: { dateTime: `${day}T14:00:00${WIB}` }, end: { dateTime: `${day}T15:00:00${WIB}` } },
]

/** Whether the owner still has to approve the one tool that is read, under MCP hub > Tools. */
async function missing(reg: Registry, connection: string) {
  const [tools, rules] = await reg.db.batch<any>([
    reg.db.prepare('SELECT t.*, c.url FROM tools t JOIN connections c ON c.id = t.connection WHERE c.enabled = 1 AND t.connection = ? AND t.name = ?').bind(connection, TOOL),
    ruleQuery(reg),
  ])
  const t = tools.results[0] as (ToolRow & { url: string }) | undefined
  return !t || t.approved !== t.definition || verdict(t, rules.results as ToolRules[]) === 'block'
}

async function events(reg: Registry, connection: string): Promise<GoogleEvent[]> {
  const day = dayOf(reg.now())
  if (demoMode(reg.env)) return demoEvents(day)
  if (!(await reg.enabled('tools'))) throw new HttpError(409, 'calendar_hub_off')
  if (await missing(reg, connection)) throw new HttpError(409, 'calendar_not_approved')
  const tool = (await reg.db.prepare('SELECT connection, name, definition FROM tools WHERE connection = ? AND name = ?').bind(connection, TOOL).first<ToolRow>())!
  const upstream = `calendar:${connection}`
  await reg.upstreams.check(upstream)
  // Local times without an offset, as the tool asks for.
  const out = await runTool(reg, 'today', tool, { startTime: `${day}T00:00:00`, endTime: `${addDays(day, 2)}T00:00:00`, timeZone: 'Asia/Jakarta', pageSize: 100, orderBy: 'startTime' })
  if ('error' in out || out.isError) {
    const code = 'error' in out ? out.error : 'tool_error'
    await reg.upstreams.failed(upstream, /sign|auth|401/i.test(code) ? 'auth' : 'down')
    throw new HttpError(502, 'calendar_failed')
  }
  await reg.upstreams.ok(upstream)
  try {
    const data = (out.structuredContent ?? JSON.parse(String((out.content[0] as { text?: unknown } | undefined)?.text))) as { events?: GoogleEvent[] }
    return data.events ?? []
  } catch {
    throw new HttpError(502, 'calendar_unreadable')
  }
}

const source: Source = {
  name: 'calendar', interval: CALENDAR_EVERY, staleAfter: CALENDAR_OLD, optional: true, cost: 8,
  due: async (reg) => !!(await calendarRow(reg))?.enabled,
  fetch: async (reg) => {
    const c = await calendarRow(reg)
    if (!c?.enabled) throw new HttpError(409, 'calendar_not_connected')
    // Meeting names are private, so they are stored sealed like mail.
    let found
    try {
      found = busyFrom(await events(reg, c.connection))
    } catch (e) {
      throw e instanceof CutOff ? new HttpError(503, 'calendar_cut_off') : e
    }
    return { payload: await seal(reg.env, BOUND, PLACE, JSON.stringify(found)), at: reg.now() }
  },
}

async function calendar(reg: Registry) {
  const c = await calendarRow(reg)
  const none = { state: 'none' as CalendarState, ok_at: 0, id: '', name: '', error: '', missing: false, events: [] as Busy[] }
  if (!c?.enabled) return none
  const s = await reg.state(source)
  const list = s.payload ? await unseal(reg.env, BOUND, PLACE, s.payload as Sealed).then((v) => JSON.parse(v) as Busy[], () => null) : null
  // Yesterday's answer says nothing sure about today.
  const old = s.ok_at < midnight(dayOf(reg.now()))
  const state: CalendarState = !list ? 'error' : s.state !== 'live' || s.error || old ? 'stale' : 'live'
  return { state, ok_at: s.ok_at, id: c.connection, name: c.name, error: s.error ?? '', missing: !demoMode(reg.env) && (await missing(reg, c.connection)), events: list ?? [] }
}

// ---- What is open ----

async function candidates(reg: Registry, off: Set<string>) {
  const now = reg.now()
  const today = dayOf(now)
  const fallback = await reg.setting(cardMinutes)
  const out: Candidate[] = []
  const [cards, mails, approvals, github, boards] = await reg.db.batch<any>([
    reg.db.prepare(`SELECT c.id, c.board_id, b.name AS board, c.title, c.status, c.priority, c.due, c.labels, c.updated_at FROM cards c JOIN boards b ON b.id = c.board_id
      WHERE b.archived_at = 0 AND (c.status IN ('todo', 'in_progress', 'review', 'waiting_input') OR (c.status = 'backlog' AND c.due <> '' AND c.due <= ?)) ORDER BY c.updated_at DESC LIMIT 200`).bind(today),
    // Work mail stays out: its attention item says how many, and nothing else leaves the Mail page.
    reg.db.prepare(`SELECT m.account, m.thread, m.at, m.level, m.unread, m.secret, m.nonce, m.key_id FROM mails m JOIN mail_accounts a ON a.connection = m.account
      WHERE a.kind = 'personal' AND m.done = 0 AND ((m.level = 'urgent' AND m.at > ?1) OR (m.level = 'important' AND m.unread = 1 AND m.at > ?2)) ORDER BY m.at DESC LIMIT 12`).bind(now - 3 * 86400, now - 86400),
    reg.db.prepare("SELECT p.id, p.tool, p.connection, p.created_at, a.name FROM approvals p LEFT JOIN agents a ON a.id = p.agent WHERE p.state = 'pending' AND p.expires_at > ? ORDER BY p.created_at").bind(now),
    reg.db.prepare("SELECT payload, ok_at FROM source_state WHERE source = 'github'"),
    reg.db.prepare('SELECT id, name FROM boards WHERE archived_at = 0 ORDER BY created_at'),
  ])
  const first = new Map((await reg.db.prepare('SELECT key, first_seen FROM attention WHERE resolved_at IS NULL').all<{ key: string; first_seen: number }>()).results.map((r) => [r.key, r.first_seen]))
  for (const i of await reg.open()) {
    // These are listed one by one below.
    if (i.code === 'mcp_approval' || i.code === 'mail_urgent' || i.code === 'kanban_today' || i.code === 'kanban_overdue') continue
    const params = i.params as Record<string, string | number>
    const severity = i.severity as 'danger' | 'warn'
    out.push({
      key: `attention:${i.key}`, kind: 'attention', module: i.module, pattern: `attention:${i.module}:${i.code}:${params.name ?? params.repo ?? ''}`,
      code: i.code, params, href: itemPath(i), severity, since: first.get(i.key) ?? now, minutes: severity === 'danger' ? 30 : 20, canDone: false, canCard: true,
    })
  }
  if (!off.has('kanban')) {
    for (const c of cards.results as CardRow[]) {
      out.push({
        key: `card:${c.id}`, kind: 'card', module: 'kanban', pattern: `card:${c.board_id}`, title: c.title, context: c.board, href: `/kanban?b=${c.board_id}&c=${c.id}`,
        due: c.due || undefined, priority: c.priority, status: c.status, since: c.updated_at,
        minutes: c.status === 'review' || c.status === 'waiting_input' ? 20 : estimate(JSON.parse(c.labels) as string[], fallback), canDone: false, canCard: false,
      })
    }
  }
  if (!off.has('mail')) {
    for (const m of mails.results as MailRow[]) {
      const w = await unseal(reg.env, `mail:${m.account}:${m.thread}`, 'mail://store', m).then((v) => JSON.parse(v) as { from: string; subject: string }, () => null)
      if (!w) continue
      out.push({
        key: `mail:${m.account}:${m.thread}`, kind: 'mail', module: 'mail', pattern: '', title: w.subject, context: w.from.replace(/\s*<[^>]*>$/, ''), href: '/mail',
        level: m.level, since: m.at, minutes: 15, canDone: true, canCard: true,
      })
    }
  }
  if (!off.has('tools')) {
    for (const a of approvals.results as { id: string; tool: string; connection: string; created_at: number; name: string | null }[]) {
      out.push({
        key: `approval:${a.id}`, kind: 'approval', module: 'tools', pattern: '', title: a.tool, context: a.name ?? a.connection, href: `/tools?approval=${a.id}`,
        since: a.created_at, minutes: 5, canDone: false, canCard: false,
      })
    }
  }
  const gh = github.results[0] as { payload: string | null; ok_at: number | null } | undefined
  if (!off.has('github') && gh?.payload) {
    for (const p of (JSON.parse(gh.payload) as { prs?: { repo: string; title: string; url: string }[] }).prs ?? []) {
      out.push({
        key: `pr:${p.url}`, kind: 'pr', module: 'github', pattern: `pr:${p.repo}`, title: p.title, context: p.repo, href: p.url,
        since: now, minutes: 20, canDone: true, canCard: true,
      })
    }
  }
  return { all: out, boards: off.has('kanban') ? [] : (boards.results as { id: string; name: string }[]) }
}

const marksSince = async (reg: Registry, at: number) => (await reg.db.prepare('SELECT * FROM today_marks WHERE at >= ? ORDER BY at').bind(at).all<Mark>()).results
const ruleRows = async (reg: Registry) => (await reg.db.prepare('SELECT * FROM today_rules ORDER BY id').all<RuleRow>()).results

function hiddenKeys(marks: Mark[], today: string, now: number) {
  return new Set(marks.filter((m) => (m.action === 'done' && m.day === today) || ((m.action === 'tomorrow' || m.action === 'later') && m.until > now)).map((m) => m.key))
}

const jevKey = (items: Item[]) => `jev:${sha256(items.slice(0, 3).map((i) => i.key).join('\n')).slice(0, 16)}`

/** Everything the page and the morning message need, ranked. */
async function build(reg: Registry) {
  const now = reg.now()
  const today = dayOf(now)
  const off = await reg.disabled()
  const [{ all, boards }, marks, rules, cal] = await Promise.all([candidates(reg, off), marksSince(reg, now - HABIT_DAYS * 86400), ruleRows(reg), calendar(reg)])
  const todays = marks.filter((m) => m.day === today)
  const accept = todays.find((m) => m.key === 'plan' && m.action === 'accept')
  const accepted = accept ? (JSON.parse(accept.words) as { keys: string[] }).keys : null
  const choices = {
    pinned: new Set(todays.filter((m) => m.action === 'pin').map((m) => m.key)),
    hidden: hiddenKeys(marks, today, now),
    rules: new Map(rules.filter((r) => r.state === 'on').map((r) => [r.pattern, r.effect])),
    jev: undefined as string | undefined,
  }
  let items = rank(all, choices, now, accepted && new Set(accepted))
  // A second opinion only counts for the same three it was asked about.
  const asked = todays.find((m) => m.key === jevKey(items) && m.action === 'jev')
  const answer = asked ? (JSON.parse(asked.words) as { key: string; confidence: number; sure: boolean }) : null
  const close = items.length > 1 && !items[0].pinned && items[0].score - items[1].score <= CLOSE
  if (answer?.sure) items = rank(all, { ...choices, jev: answer.key }, now, accepted && new Set(accepted))

  const start = await reg.setting(startHour), end = await reg.setting(endHour)
  const from = Math.max(Math.ceil(now / 300) * 300, midnight(today) + start * 3600)
  const to = midnight(today) + end * 3600
  // An accepted plan keeps its order. What is new since then goes behind it, unless pinned.
  const order = accepted ? new Map(accepted.map((k, i) => [k, i])) : null
  const planned = order ? [...items].sort((a, b) => Number(b.pinned) - Number(a.pinned) || (order.get(a.key) ?? 1e9) - (order.get(b.key) ?? 1e9)) : items
  const laid = plan(planned, cal.events, from, Math.max(from, to))
  const meetings = cal.events.filter((e) => e.to > midnight(today) && e.from < midnight(addDays(today, 1)))
  return { now, today, off, all, items, boards, marks, rules, cal, meetings, plan: { ...laid, accepted: !!accepted }, phase: phaseOf(now, end), jev: { close, answer } }
}

async function doneToday(reg: Registry, marks: Mark[], today: string): Promise<Done[]> {
  const since = midnight(today)
  const [cards, fixed] = await reg.db.batch<any>([
    reg.db.prepare("SELECT c.id, c.title, MAX(e.at) AS at FROM card_events e JOIN cards c ON c.id = e.card_id WHERE e.at >= ? AND e.kind = 'moved' AND json_extract(e.data, '$.to') = 'done' AND c.status = 'done' GROUP BY c.id LIMIT 30").bind(since),
    reg.db.prepare("SELECT target, params, at FROM events WHERE at >= ? AND kind = 'attention' AND action = 'attention.resolved' ORDER BY at DESC LIMIT 20").bind(since),
  ])
  const out: Done[] = [
    ...(cards.results as { id: string; title: string; at: number }[]).map((c): Done => ({ key: `card:${c.id}`, kind: 'card', at: c.at, title: c.title })),
    ...(fixed.results as { target: string; params: string; at: number }[]).filter((e) => e.target !== 'mcp_approval' && !e.target.startsWith('kanban_')).map((e, i): Done => ({ key: `fixed:${e.at}:${i}`, kind: 'attention', at: e.at, code: e.target, params: JSON.parse(e.params) })),
    ...marks.filter((m) => m.action === 'done' && m.day === today).map((m): Done => {
      const w = JSON.parse(m.words) as Words
      return { key: m.key, kind: w.kind, at: m.at, title: w.label || undefined }
    }),
  ]
  return out.sort((a, b) => b.at - a.at)
}

const meta = async (reg: Registry, key: string) => (await reg.db.prepare('SELECT value FROM meta WHERE key = ?').bind(key).first<{ value: number }>())?.value ?? 0

/** What broke and what recovered while the owner was away. A problem that did both is one line. */
async function changes(reg: Registry, since: number): Promise<Change[]> {
  const { results } = await reg.db.prepare("SELECT at, module, action, target, params FROM events WHERE at > ? AND kind = 'attention' AND action IN ('attention.opened', 'attention.resolved') AND target <> 'mcp_approval' AND module <> 'kanban' ORDER BY at, id LIMIT 200")
    .bind(since).all<{ at: number; module: string; action: string; target: string; params: string }>()
  const open = new Map<string, Change>()
  const out: Change[] = []
  for (const e of results) {
    const params = JSON.parse(e.params) as Record<string, string | number>
    // The count may differ between opening and closing; the thing it is about does not.
    const id = `${e.module} ${e.target} ${params.name ?? params.repo ?? params.source ?? ''}`
    const was = open.get(id)
    if (e.action === 'attention.opened') {
      const c: Change = { code: e.target, params, module: e.module, at: e.at, state: 'opened' }
      open.set(id, c)
      out.push(c)
    } else if (was) {
      was.state = 'recovered'
      was.minutes = Math.max(1, Math.round((e.at - was.at) / 60))
      was.at = e.at
      open.delete(id)
    } else out.push({ code: e.target, params, module: e.module, at: e.at, state: 'resolved' })
  }
  return out.sort((a, b) => b.at - a.at).slice(0, 12)
}

const label = (c: Candidate): Words => ({ kind: c.kind, code: c.code, params: c.params, label: c.kind === 'card' || c.kind === 'pr' ? c.context ?? '' : '' })

async function problems(reg: Registry, off: Set<string>, cal: CalendarState) {
  const out: Today['problems'] = []
  if (cal === 'stale' || cal === 'error') out.push('calendar')
  if (!off.has('mail') && (await reg.db.prepare("SELECT 1 FROM mail_accounts a JOIN connections c ON c.id = a.connection WHERE c.enabled = 1 AND (a.error <> '' OR a.synced_at < ?)").bind(reg.now() - 1800).first())) out.push('mail')
  const gh = await reg.db.prepare("SELECT ok_at, error FROM source_state WHERE source = 'github'").first<{ ok_at: number | null; error: string }>()
  if (!off.has('github') && gh && (gh.error || (gh.ok_at ?? 0) < reg.now() - 1800)) out.push('github')
  return out
}

/** Remembers this look, so the next visit can say what happened in between. Not an action of the owner, so not audited. */
async function visit(reg: Registry) {
  const now = reg.now()
  const seen = await meta(reg, 'today_seen')
  const set = (key: string, value: number) => reg.db.prepare('INSERT INTO meta VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(key, value)
  // Staying on the page must not write on every refresh.
  if (now - seen >= 60) await reg.db.batch([...(seen && now - seen >= VISIT ? [set('today_before', seen)] : []), set('today_seen', now)])
}

async function view(reg: Registry): Promise<Today> {
  await visit(reg)
  const b = await build(reg)
  const since = (await meta(reg, 'today_before')) || b.now - 86400
  const decided = new Set(b.rules.map((r) => r.pattern))
  const named = new Map(b.marks.filter((m) => m.pattern).map((m) => [m.pattern, JSON.parse(m.words) as Words]))
  const suggestions: Suggestion[] = habits(b.marks, decided).map((h) => ({ ...h, ...named.get(h.pattern)! }))
  const rules: Rule[] = b.rules.filter((r) => r.state === 'on').map((r) => ({ id: r.id, pattern: r.pattern, effect: r.effect, ...(JSON.parse(r.words) as Words) }))
  const { events: _, ...cal } = b.cal
  const connections = (await reg.db.prepare('SELECT id, name, url FROM connections WHERE enabled = 1 ORDER BY name').all<{ id: string; name: string; url: string }>()).results
  return {
    now: b.now, day: b.today, phase: b.phase, items: b.items, plan: b.plan, events: b.meetings, calendar: cal,
    free: b.off.has('tools') ? [] : connections.filter((c) => c.id !== cal.id && appOf(c.url)?.id === 'google-calendar').map((c) => ({ id: c.id, name: c.name })),
    problems: await problems(reg, b.off, cal.state), done: await doneToday(reg, b.marks, b.today), since: { at: since, changes: await changes(reg, since) },
    rules, suggestions,
    jev: { on: (await reg.setting(useJev)) && !b.off.has('jev') && (demoMode(reg.env) || hasJev(reg.env)), ...b.jev },
    boards: b.boards,
  }
}

// ---- What the owner does ----

const ok = () => json({ ok: true })
const bad = () => new HttpError(400, 'invalid_input')

async function find(reg: Registry, key: unknown) {
  const { all } = await candidates(reg, await reg.disabled())
  const c = all.find((x) => x.key === key)
  if (!c) throw new HttpError(404, 'not_found')
  return c
}

const mark = (reg: Registry, key: string, action: string, pattern: string, w: object, until = 0) =>
  reg.db.prepare(`INSERT INTO today_marks (day, key, action, pattern, words, until, at) VALUES (?,?,?,?,?,?,?)
    ON CONFLICT(day, key, action) DO UPDATE SET words = excluded.words, until = excluded.until, at = excluded.at`).bind(dayOf(reg.now()), key, action, pattern, JSON.stringify(w), until, reg.now())

const mailOf = (key: string) => {
  const [, account, thread] = key.split(':')
  return { account, thread }
}

async function decide(reg: Registry, req: Request) {
  const { key, action } = await body(req)
  if (typeof key !== 'string') throw bad()
  const now = reg.now(), today = dayOf(now)
  if (action === 'unpin' || action === 'undo') {
    await reg.db.prepare(`DELETE FROM today_marks WHERE key = ? AND day = ? ${action === 'unpin' ? "AND action = 'pin'" : ''}`).bind(key, today).run()
    if (action === 'undo' && key.startsWith('attention:')) await reg.snooze(key.slice('attention:'.length), null)
    if (action === 'undo' && key.startsWith('mail:')) await reg.db.prepare('UPDATE mails SET done = 0 WHERE account = ? AND thread = ?').bind(mailOf(key).account, mailOf(key).thread).run()
    return ok()
  }
  if (!['done', 'tomorrow', 'later', 'pin'].includes(action as string)) throw bad()
  const c = await find(reg, key)
  if (action === 'done' && !c.canDone) throw bad()
  const until = action === 'later' ? now + 3 * 3600 : action === 'tomorrow' ? midnight(addDays(today, 1)) + (await reg.setting(startHour)) * 3600 : 0
  // The bell follows, so one snooze is enough.
  if (c.kind === 'attention' && until) await reg.snooze(c.key.slice('attention:'.length), until)
  if (c.kind === 'mail' && action === 'done') await reg.db.prepare('UPDATE mails SET done = 1 WHERE account = ? AND thread = ?').bind(mailOf(c.key).account, mailOf(c.key).thread).run()
  // Putting something off takes back that it goes first.
  if (action !== 'pin') await reg.db.prepare("DELETE FROM today_marks WHERE key = ? AND day = ? AND action = 'pin'").bind(c.key, today).run()
  await reg.db.batch([
    mark(reg, c.key, action as string, c.pattern, label(c), until),
    reg.db.prepare('DELETE FROM today_marks WHERE at < ?').bind(now - KEEP),
  ])
  return ok()
}

async function toCard(reg: Registry, req: Request) {
  const b = await body(req)
  if (!(await reg.enabled('kanban'))) throw new HttpError(403, 'module_off')
  const c = await find(reg, b.key)
  if (!c.canCard || typeof b.board !== 'string') throw bad()
  const title = c.title ?? attentionWords('en', c.code!, JSON.stringify(c.params))
  const prompt = c.kind === 'pr' ? c.href : ''
  const id = await createCard(reg, OWNER, b.board, { status: 'todo', title: title.slice(0, 200) || '—', prompt })
  // The card carries it from here.
  await reg.db.batch([mark(reg, c.key, 'done', '', { kind: c.kind, label: title.slice(0, 200) } satisfies Words)])
  return json({ ok: true, id })
}

async function accept(reg: Registry) {
  const b = await build(reg)
  await reg.db.batch([mark(reg, 'plan', 'accept', '', { keys: b.items.map((i) => i.key) })])
  return ok()
}

async function setRule(reg: Registry, req: Request) {
  const { pattern, effect } = await body(req)
  if (typeof pattern !== 'string' || !['hide', 'lower', 'raise', 'no'].includes(effect as string)) throw bad()
  // Only for something Orbit has seen the owner do, or has on the page now.
  const seen = await reg.db.prepare("SELECT words FROM today_marks WHERE pattern = ? AND pattern <> '' ORDER BY at DESC LIMIT 1").bind(pattern).first<{ words: string }>()
  if (!seen) throw new HttpError(404, 'not_found')
  const n = await reg.db.prepare('SELECT COUNT(*) AS n FROM today_rules').first<{ n: number }>()
  if (n!.n >= 100) throw new HttpError(409, 'today_rules_full')
  await reg.db.prepare(`INSERT INTO today_rules (pattern, effect, state, words, created_at) VALUES (?,?,?,?,?)
    ON CONFLICT(pattern) DO UPDATE SET effect = excluded.effect, state = excluded.state`)
    .bind(pattern, effect === 'no' ? 'lower' : effect, effect === 'no' ? 'no' : 'on', seen.words, reg.now()).run()
  return ok()
}

/** A second opinion on a close call. The only place this page spends tokens, and only when asked. */
async function ask(reg: Registry) {
  if (!(await reg.setting(useJev))) throw new HttpError(403, 'today_jev_off')
  const b = await build(reg)
  const top = b.items.slice(0, 3)
  if (top.length < 2) throw new HttpError(409, 'today_nothing_to_ask')
  // No mail words leave Orbit from here.
  const name = (i: Item) => (i.kind === 'mail' ? 'An unread email' : i.title ?? attentionWords('en', i.code!, JSON.stringify(i.params)))
  const criteria = Object.fromEntries(top.map((i, n) => [`c${n + 1}`, `${name(i)} (${i.reasons.join(', ')})`.slice(0, 200)]))
  const { answers } = await askJev(reg, {
    caller: 'owner', feature: 'today', state: `Today is ${b.today}. One person has to pick what to do first.`,
    questions: { first: { type: 'choice', instructions: 'Which of these should be done first?', criteria } },
  })
  const a = answers.first
  const picked = a?.type === 'choice' ? top[Number(a.choice.slice(1)) - 1] : undefined
  if (!picked || a?.type !== 'choice') throw new HttpError(502, 'jev_failed')
  await reg.db.batch([mark(reg, jevKey(b.items), 'jev', '', { key: picked.key, confidence: a.confidence, sure: a.confidence * 100 >= (await reg.setting(sure)) })])
  return ok()
}

async function sync(reg: Registry) {
  await reg.poll(today, source, 'user')
  const s = await reg.state(source)
  if (s.error) throw new HttpError(502, s.error)
  return ok()
}

const reads: Read[] = []
const writes: Write[] = [
  { method: 'POST', path: /^marks$/, own: true, run: (reg, _, req) => decide(reg, req) },
  { method: 'POST', path: /^card$/, own: true, run: (reg, _, req) => toCard(reg, req) },
  { method: 'POST', path: /^accept$/, own: true, run: (reg) => accept(reg) },
  { method: 'DELETE', path: /^accept$/, own: true, run: async (reg) => {
    await reg.db.prepare("DELETE FROM today_marks WHERE key = 'plan' AND day = ?").bind(dayOf(reg.now())).run()
    return ok()
  } },
  { method: 'POST', path: /^rules$/, own: true, run: (reg, _, req) => setRule(reg, req) },
  { method: 'DELETE', path: /^rules\/(\d+)$/, own: true, run: async (reg, [id]) => {
    const r = await reg.db.prepare('DELETE FROM today_rules WHERE id = ?').bind(id).run()
    if (r.meta.changes !== 1) throw new HttpError(404, 'not_found')
    return ok()
  } },
  { method: 'POST', path: /^jev$/, own: true, run: (reg) => ask(reg) },
  // Reading a calendar is a new permission, so it asks for the passkey.
  { method: 'POST', path: /^calendar$/, own: true, fresh: true, run: async (reg, _, req) => {
    const { connection } = await body(req)
    const c = typeof connection === 'string' ? await reg.db.prepare('SELECT id, url FROM connections WHERE id = ?').bind(connection).first<{ id: string; url: string }>() : null
    if (!c || appOf(c.url)?.id !== 'google-calendar') throw bad()
    await reg.db.batch([
      reg.db.prepare('DELETE FROM today_calendar'),
      reg.db.prepare('INSERT INTO today_calendar (connection, added_at) VALUES (?, ?)').bind(c.id, reg.now()),
      reg.db.prepare("DELETE FROM source_state WHERE source = 'calendar'"),
    ])
    return ok()
  } },
  { method: 'DELETE', path: /^calendar$/, own: true, run: async (reg) => {
    await reg.db.batch([reg.db.prepare('DELETE FROM today_calendar'), reg.db.prepare("DELETE FROM source_state WHERE source = 'calendar'")])
    return ok()
  } },
  { method: 'POST', path: /^calendar\/sync$/, own: true, run: (reg) => sync(reg) },
]

/** The short message of the morning. Card and pull request titles, but never a word of a mail. */
export async function briefing(reg: Registry, lang: 'en' | 'id') {
  const b = await build(reg)
  const w = lang === 'id' ? kata.today.message : words.today.message
  const name = (i: Item) => (i.kind === 'mail' ? w.mail : i.kind === 'approval' ? w.approval : i.title ?? attentionWords(lang, i.code!, JSON.stringify(i.params))).slice(0, 100)
  const top = b.items.slice(0, 3).map((i, n) => `${n + 1}. ${name(i)}`)
  const meetings = b.meetings.filter((e) => !e.allDay).length
  const facts = [
    b.cal.state === 'live' ? w.meetings.replace('{{n}}', String(meetings)) : b.cal.state === 'none' ? '' : w.calendar,
    b.items.length > 3 ? w.more.replace('{{n}}', String(b.items.length - 3)) : '',
    b.plan.overflow.length ? w.over.replace('{{n}}', String(b.plan.overflow.length)) : '',
  ].filter(Boolean)
  return [`☀️ ${w.title}`, top.length ? top.join('\n') : w.clear, facts.join('\n'), `${reg.env.ORBIT_ORIGIN}/today`].filter(Boolean).join('\n\n')
}

export const today: Module = {
  id: 'today',
  sources: (_: Env) => [source],
  read: view,
  reads,
  writes,
  // It only repeats what the others raised, so it raises nothing of its own.
  attention: async () => [],
  briefing: { at: morning, text: briefing },
  settings: [startHour, endHour, cardMinutes, useJev, morning],
}
