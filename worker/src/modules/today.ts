// The Today page: what to do next, a plan that fits the day, and what changed. It reads what
// the other modules already stored, so opening it asks no outside service, and ranks it with
// the rules in today-engine.ts. No model is involved unless the owner presses "Ask Jev".
import { mondayOf } from '../../../web/src/days.ts'
import { itemPath } from '../../../web/src/paths.ts'
import type { Calendar, CalendarAccount, CalendarState, Change, Done, Due, Effect, Item, Kind, Meeting, Rule, Suggestion, Today } from '../../../web/src/today.ts'
import { title as attentionWords } from '../alerts.ts'
import { appOf } from '../catalogue.ts'
import { demoMode, type Env } from '../env.ts'
import { askJev, hasKey as hasJev, sure } from '../jev.ts'
import type { Module, Read, Registry, Reminder, Source, Write } from '../registry.ts'
import { ruleQuery, type Rule as ToolRules } from '../rules.ts'
import { choice } from '../settings.ts'
import { addDays, type Busy, type Candidate, CLOSE, dayOf, estimate, HABIT_DAYS, habits, measured, midnight, phaseOf, plan, rank, sortOf } from '../today-engine.ts'
import { CutOff, why } from '../upstreams.ts'
import { body, HttpError, json, sha256 } from '../util.ts'
import { seal, type Sealed, unseal } from '../vault.ts'
import { createCard, OWNER } from './kanban.ts'
import { parse } from './renewal.ts'
import { runTool, type ToolRow, verdict } from './tools.ts'
import words from '../../../web/src/i18n/today.en.ts'
import kata from '../../../web/src/i18n/today.id.ts'

const startHour = choice('modules.today.start', { options: [6, 7, 8, 9, 10], default: 9, unit: 'hour' })
const endHour = choice('modules.today.end', { options: [16, 17, 18, 19, 20, 22], default: 18, unit: 'hour' })
const cardMinutes = choice('modules.today.minutes', { options: [30, 60, 90, 120], default: 60, unit: 'count' })
const useJev = choice('modules.today.jev', { options: [true, false], default: false, safer: 'last' })
const morning = choice('modules.today.morning', { options: ['off', 6, 7, 8, 9], default: 'off', unit: 'hour' })

const remind = choice('modules.today.remind', { options: ['off', 5, 10, 15, 30], default: 10, unit: 'count' })

const CALENDAR_EVERY = 900
const CALENDAR_OLD = 3600
/** Days ahead that are read, and the most answers of 250 events that are fetched for them. */
const AHEAD = 45
const PAGES = 2
const TOOL = 'list_events'
const PLACE = 'calendar://store'
const BOUND = 'today:calendar'
const KEEP = 60 * 86400
/** A visit is over after this much quiet; the next one shows what happened in between. */
const VISIT = 1800
const WIB = '+07:00'
/** The items that the desktop app gets. */
const GLANCE = 20

type CardRow = { id: string; board_id: string; board: string; title: string; status: string; priority: number; due: string; labels: string; updated_at: number }
type MailRow = Sealed & { account: string; thread: string; at: number; level: 'urgent' | 'important'; unread: number }
type Mark = { day: string; key: string; action: string; pattern: string; words: string; until: number; at: number }
type RuleRow = { id: number; pattern: string; effect: Effect; state: string; words: string }
type Words = { kind: Kind; code?: string; params?: Record<string, string | number>; label: string }

const MAX_CALENDARS = 6
const COLORS = 6
const ID = '([a-z0-9][a-z0-9-]{0,39})'

type CalendarRow = { connection: string; name: string; enabled: number; color: number }
const calendarRows = async (reg: Registry) => (await reg.db.prepare(
  'SELECT t.connection, c.name, c.enabled, COALESCE(o.color, -1) AS color FROM today_calendar t JOIN connections c ON c.id = t.connection LEFT JOIN today_calendar_color o ON o.connection = t.connection WHERE c.enabled = 1 ORDER BY t.added_at, t.connection',
).all<CalendarRow>()).results

// ---- Calendar ----

type GoogleTime = { date?: string; dateTime?: string }
type GoogleEvent = { summary?: string; status?: string; start?: GoogleTime; end?: GoogleTime; availability?: string; transparency?: string; location?: string; htmlLink?: string; conferenceData?: { videoEntryPoint?: { uri?: string } }; attendees?: { self?: boolean; responseStatus?: string }[] }

const moment = (t: GoogleTime | undefined) => {
  if (t?.date) return Date.parse(`${t.date}T00:00:00${WIB}`) / 1000
  const v = t?.dateTime ?? ''
  return Math.floor(Date.parse(/(Z|[+-]\d\d:?\d\d)$/.test(v) ? v : v + WIB) / 1000)
}

const https = (v: unknown) => (typeof v === 'string' && v.length < 1000 && URL.canParse(v) && new URL(v).protocol === 'https:' ? v : undefined)

/** What the owner goes to. Cancelled and declined entries are dropped, and "free" ones take no time. */
export function busyFrom(events: GoogleEvent[]): Busy[] {
  return events.flatMap((e) => {
    const from = moment(e.start), to = moment(e.end)
    if (e.status === 'cancelled' || e.attendees?.some((a) => a.self && a.responseStatus === 'declined') || !from || !to || to <= from) return []
    return [{ from, to, title: String(e.summary ?? '').slice(0, 200), allDay: !!e.start?.date,
      ...((e.availability === 'AVAILABILITY_FREE' || e.transparency === 'transparent') && { free: true }),
      where: e.location ? String(e.location).slice(0, 200) : undefined, join: https(e.conferenceData?.videoEntryPoint?.uri), link: https(e.htmlLink) }]
  })
}

/** Two meetings today, and enough around it to fill a month. Secondary accounts get distinct personal events. */
const demoEvents = (day: string, slot = 0): GoogleEvent[] => {
  const at = (n: number, from: string, to: string, summary: string, more: GoogleEvent = {}): GoogleEvent =>
    ({ summary, start: { dateTime: `${addDays(day, n)}T${from}:00${WIB}` }, end: { dateTime: `${addDays(day, n)}T${to}:00${WIB}` }, ...more })
  const call = { conferenceData: { videoEntryPoint: { uri: 'https://meet.google.com/demo' } } }
  if (slot > 0) {
    return [
      at(0, '12:00', '13:00', 'Lunch with Maya', { location: 'Senopati' }),
      at(0, '14:30', '15:15', 'School pickup', { location: 'South gate' }),
      at(1, '18:00', '19:00', 'Gym', { location: 'Studio' }),
      at(2, '16:00', '17:00', 'Dentist', { location: 'Clinic' }),
      at(4, '11:00', '12:00', 'Coffee catch-up'),
      { summary: 'Family dinner', start: { date: addDays(day, 3) }, end: { date: addDays(day, 4) }, availability: 'AVAILABILITY_FREE' },
    ]
  }
  const weekday = (n: number) => ![0, 6].includes(new Date(`${addDays(day, n)}T00:00:00Z`).getUTCDay())
  return [
    at(0, '10:00', '10:30', 'Standup', call), at(0, '14:00', '15:00', 'Design review', { ...call, location: 'Room 2' }),
    ...Array.from({ length: 30 }, (_, i) => i + 1).filter(weekday).map((n) => at(n, '10:00', '10:30', 'Standup', call)),
    at(1, '13:00', '14:30', 'Portfolio workshop'), at(2, '16:00', '17:00', 'Dentist', { location: 'Clinic' }), at(3, '10:15', '11:00', '1:1'), at(6, '15:00', '16:00', 'Sprint planning', call),
    { summary: 'New year', start: { date: addDays(day, 6) }, end: { date: addDays(day, 7) }, availability: 'AVAILABILITY_FREE' },
    { summary: 'Leave', start: { date: addDays(day, 9) }, end: { date: addDays(day, 11) } },
  ]
}

/** Whether the owner still has to approve the one tool that is read, under MCP hub > Tools. */
async function missing(reg: Registry, connection: string) {
  const [tools, rules] = await reg.db.batch<any>([
    reg.db.prepare('SELECT t.*, c.url FROM tools t JOIN connections c ON c.id = t.connection WHERE c.enabled = 1 AND t.connection = ? AND t.name = ?').bind(connection, TOOL),
    ruleQuery(reg),
  ])
  const t = tools.results[0] as (ToolRow & { url: string }) | undefined
  return !t || t.approved !== t.definition || verdict(t, rules.results as ToolRules[]) === 'block'
}

/** From the start of the month, or of the week when that began earlier. */
function span(now: number) {
  const day = dayOf(now)
  const monday = mondayOf(day)
  const month = `${day.slice(0, 7)}-01`
  return { from: monday < month ? monday : month, to: addDays(day, AHEAD) }
}

type Stored = { events: Busy[]; from: number; to: number }
type AccountCache = Stored & { ok_at: number; tried_at: number; error: string }
type MultiStored = { accounts: Record<string, AccountCache> }

async function events(reg: Registry, connection: string, slot = 0): Promise<Stored> {
  const { from, to } = span(reg.now())
  const all = { from: midnight(from), to: midnight(to) }
  if (demoMode(reg.env)) return { ...all, events: busyFrom(demoEvents(dayOf(reg.now()), slot)) }
  if (!(await reg.enabled('tools'))) throw new HttpError(409, 'calendar_hub_off')
  if (await missing(reg, connection)) throw new HttpError(409, 'calendar_not_approved')
  const tool = (await reg.db.prepare('SELECT connection, name, definition FROM tools WHERE connection = ? AND name = ?').bind(connection, TOOL).first<ToolRow>())!
  const upstream = `calendar:${connection}`
  await reg.upstreams.check(upstream)
  const found: GoogleEvent[] = []
  let pageToken: string | undefined
  let size = 250
  for (let page = 0; page < (size === 250 ? PAGES : PAGES * 3); page++) {
    // Local times without an offset, as the tool asks for.
    const out = await runTool(reg, 'today', tool, { startTime: `${from}T00:00:00`, endTime: `${to}T00:00:00`, timeZone: 'Asia/Jakarta', pageSize: size, orderBy: 'startTime', ...(pageToken && { pageToken }) })
    if ('error' in out || out.isError) {
      const { code, reason } = why(out)
      // A busy calendar can answer with more than the hub takes. Ask again in smaller pieces.
      if (code === 'too_large' && size > 50) { size = 50; page = -1; found.length = 0; pageToken = undefined; continue }
      await reg.upstreams.failed(upstream, reason)
      throw new HttpError(502, code === 'too_large' ? 'calendar_too_large' : 'calendar_failed')
    }
    try {
      const data = (out.structuredContent ?? JSON.parse(String((out.content[0] as { text?: unknown } | undefined)?.text))) as { events?: GoogleEvent[]; nextPageToken?: string }
      found.push(...(data.events ?? []))
      pageToken = data.nextPageToken || undefined
    } catch {
      throw new HttpError(502, 'calendar_unreadable')
    }
    if (!pageToken) break
  }
  await reg.upstreams.ok(upstream)
  // With more than fits, the days after the last one that was read are unknown, not empty.
  const last = pageToken ? moment(found.at(-1)?.start) : 0
  return { from: all.from, to: last ? midnight(dayOf(last)) : all.to, events: busyFrom(found) }
}

/** Reads either the multi-account cache or a legacy single-calendar blob. */
async function stored(reg: Registry, payload: unknown, fallbackId?: string, fallbackMeta?: { ok_at: number; tried_at: number; error: string }): Promise<MultiStored | null> {
  if (!payload) return null
  const raw = await unseal(reg.env, BOUND, PLACE, payload as Sealed).then((v) => JSON.parse(v) as MultiStored | Stored, () => null)
  if (!raw) return null
  if ('accounts' in raw && raw.accounts && typeof raw.accounts === 'object') return raw
  if ('events' in raw && Array.isArray(raw.events) && fallbackId) {
    return {
      accounts: {
        [fallbackId]: {
          events: raw.events, from: raw.from, to: raw.to,
          ok_at: fallbackMeta?.ok_at ?? 0, tried_at: fallbackMeta?.tried_at ?? 0, error: fallbackMeta?.error ?? '',
        },
      },
    }
  }
  return null
}

const source: Source = {
  name: 'calendar', interval: CALENDAR_EVERY, staleAfter: CALENDAR_OLD, optional: true, cost: 12,
  due: async (reg) => (await calendarRows(reg)).length > 0,
  fetch: async (reg) => {
    const rows = await calendarRows(reg)
    if (!rows.length) throw new HttpError(409, 'calendar_not_connected')
    const prevState = await reg.state(source)
    const prev = await stored(reg, prevState.payload, rows[0]?.connection, { ok_at: prevState.ok_at, tried_at: prevState.tried_at, error: prevState.error ?? '' })
    const now = reg.now()
    const accounts: Record<string, AccountCache> = {}
    let succeeded = 0
    let lastError: unknown = null
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]
      const old = prev?.accounts[r.connection]
      try {
        const found = await events(reg, r.connection, i)
        accounts[r.connection] = { ...found, ok_at: now, tried_at: now, error: '' }
        succeeded++
      } catch (e) {
        const err = e instanceof CutOff ? new HttpError(503, 'calendar_cut_off') : e
        lastError = err
        const code = err instanceof HttpError ? err.message : 'calendar_failed'
        accounts[r.connection] = {
          events: old?.events ?? [], from: old?.from ?? 0, to: old?.to ?? 0,
          ok_at: old?.ok_at ?? 0, tried_at: now, error: code,
        }
      }
    }
    if (succeeded === 0 && lastError) throw lastError
    // Meeting names are private, so they are stored sealed like mail.
    return { payload: await seal(reg.env, BOUND, PLACE, JSON.stringify({ accounts } satisfies MultiStored)), at: now }
  },
}

const colorOf = (row: CalendarRow, index: number) => (row.color >= 0 && row.color < COLORS ? row.color : index % COLORS)

async function calendar(reg: Registry) {
  const rows = await calendarRows(reg)
  const none = { state: 'none' as CalendarState, ok_at: 0, id: '', name: '', error: '', missing: false, events: [] as Meeting[], read: { from: 0, to: 0 }, accounts: [] as CalendarAccount[] }
  if (!rows.length) return none
  const s = await reg.state(source)
  const cache = await stored(reg, s.payload, rows[0].connection, { ok_at: s.ok_at, tried_at: s.tried_at, error: s.error ?? '' })
  const startOfToday = midnight(dayOf(reg.now()))
  const isDemo = demoMode(reg.env)
  const accounts: CalendarAccount[] = []
  const merged: Meeting[] = []
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]
    const color = colorOf(r, i)
    const acc = cache?.accounts[r.connection]
    const miss = !isDemo && (await missing(reg, r.connection))
    const okAt = acc?.ok_at ?? 0
    const err = acc?.error || (!acc && s.error ? s.error : '')
    const old = okAt < startOfToday
    const accState: Exclude<CalendarState, 'none'> = !acc || (!okAt && err) ? 'error' : err || old || s.state !== 'live' ? 'stale' : 'live'
    accounts.push({
      id: r.connection, name: r.name, state: accState, ok_at: okAt, error: err, missing: miss, color,
      read: { from: acc?.from ?? 0, to: acc?.to ?? 0 },
    })
    for (const ev of acc?.events ?? []) {
      merged.push({ ...ev, account: r.connection, accountName: r.name, color })
    }
  }
  merged.sort((a, b) => a.from - b.from || a.to - b.to)
  const liveReads = accounts.filter((a) => a.read.to > 0)
  const read = liveReads.length
    ? { from: Math.max(...liveReads.map((a) => a.read.from)), to: Math.min(...liveReads.map((a) => a.read.to)) }
    : { from: 0, to: 0 }
  const state: CalendarState = accounts.every((a) => a.state === 'error')
    ? 'error'
    : accounts.every((a) => a.state === 'live')
      ? 'live'
      : 'stale'
  const first = accounts[0]
  return {
    state,
    ok_at: Math.max(0, ...accounts.map((a) => a.ok_at)),
    id: first.id,
    name: accounts.length === 1 ? first.name : accounts.map((a) => a.name).join(', '),
    error: accounts.find((a) => a.error)?.error ?? '',
    missing: accounts.some((a) => a.missing),
    events: merged,
    read,
    accounts,
  }
}

async function freeCalendars(reg: Registry, off: Set<string>, connectedIds: Set<string>) {
  if (off.has('tools')) return []
  const connections = (await reg.db.prepare('SELECT id, name, url FROM connections WHERE enabled = 1 ORDER BY name').all<{ id: string; name: string; url: string }>()).results
  return connections.filter((c) => !connectedIds.has(c.id) && appOf(c.url)?.id === 'google-calendar').map((c) => ({ id: c.id, name: c.name }))
}

// ---- What is open ----

async function candidates(reg: Registry, off: Set<string>) {
  const now = reg.now()
  const today = dayOf(now)
  const fallback = await reg.setting(cardMinutes)
  const out: Candidate[] = []
  const [cards, mails, approvals, github, boards, sessions] = await reg.db.batch<any>([
    reg.db.prepare(`SELECT c.id, c.board_id, b.name AS board, c.title, c.status, c.priority, c.due, c.labels, c.updated_at FROM cards c JOIN boards b ON b.id = c.board_id
      WHERE b.archived_at = 0 AND (c.status IN ('todo', 'in_progress', 'review', 'waiting_input') OR (c.status = 'backlog' AND c.due <> '' AND c.due <= ?)) ORDER BY c.updated_at DESC LIMIT 200`).bind(today),
    // Work mail stays out: its attention item says how many, and nothing else leaves the Mail page.
    reg.db.prepare(`SELECT m.account, m.thread, m.at, m.level, m.unread, m.secret, m.nonce, m.key_id FROM mails m JOIN mail_accounts a ON a.connection = m.account
      WHERE a.kind = 'personal' AND m.done = 0 AND m.level IN ('urgent', 'important') AND ((m.level = 'urgent' AND m.at > ?1) OR (m.level = 'important' AND m.unread = 1 AND m.at > ?2))
      -- The plus keeps SQLite on the small index of open mail instead of walking all mail by date.
      ORDER BY +m.at DESC LIMIT 12`).bind(now - 3 * 86400, now - 86400),
    reg.db.prepare("SELECT p.id, p.tool, p.connection, p.created_at, a.name FROM approvals p LEFT JOIN agents a ON a.id = p.agent WHERE p.state = 'pending' AND p.expires_at > ? ORDER BY p.created_at").bind(now),
    reg.db.prepare("SELECT payload, ok_at FROM source_state WHERE source = 'github'"),
    reg.db.prepare('SELECT id, name FROM boards WHERE archived_at = 0 ORDER BY created_at'),
    reg.db.prepare('SELECT key, kind, minutes, done FROM today_focus WHERE at >= ? ORDER BY at DESC LIMIT 500').bind(now - KEEP),
  ])
  const usual = measured(sessions.results as { key: string; kind: string; minutes: number; done: number }[])
  const first = await reg.firstSeen()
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
      const labels = JSON.parse(c.labels) as string[]
      out.push({
        key: `card:${c.id}`, kind: 'card', module: 'kanban', pattern: `card:${c.board_id}`, title: c.title, context: c.board, href: `/kanban?b=${c.board_id}&c=${c.id}`,
        due: c.due || undefined, priority: c.priority, status: c.status, since: c.updated_at,
        minutes: c.status === 'review' || c.status === 'waiting_input' ? 20 : estimate(labels, fallback), sized: estimate(labels, 0) > 0, canDone: false, canCard: false,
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
  // A size that the owner wrote on the card wins over what others took.
  for (const c of out) {
    const minutes = c.sized && c.status !== 'review' && c.status !== 'waiting_input' ? undefined : usual.get(sortOf(c))
    if (minutes) Object.assign(c, { minutes, measured: true })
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
  return { now, today, off, all, items, boards, marks, rules, cal, meetings, plan: { ...laid, accepted: !!accepted }, phase: phaseOf(now, end), hours: [start, end] as [number, number], jev: { close, answer } }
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
  const { events: _, read: __, accounts: calendars, ...cal } = b.cal
  const connectedIds = new Set(calendars.map((c) => c.id))
  return {
    now: b.now, day: b.today, phase: b.phase, items: b.items, plan: b.plan, hours: b.hours, events: b.meetings, calendar: cal, calendars,
    free: await freeCalendars(reg, b.off, connectedIds),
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

export async function decide(reg: Registry, { key, action }: Record<string, unknown>) {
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

/** What the timer of the desktop app counted. The same session twice, such as after a lost answer, counts once. */
export async function timed(reg: Registry, { key, started, minutes, done }: Record<string, unknown>) {
  const now = reg.now()
  const whole = (v: unknown, from: number, to: number): v is number => Number.isInteger(v) && (v as number) >= from && (v as number) <= to
  if (typeof key !== 'string' || !whole(started, now - KEEP, now + 300) || !whole(minutes, 1, 480) || typeof done !== 'boolean') throw bad()
  const c = (await candidates(reg, await reg.disabled())).all.find((x) => x.key === key)
  // The card may be done already, which is when its time is known best.
  const card = !c && key.startsWith('card:') ? await reg.db.prepare('SELECT board_id FROM cards WHERE id = ?').bind(key.slice(5)).first<{ board_id: string }>() : null
  if (!c && !card) throw new HttpError(404, 'not_found')
  await reg.db.batch([
    reg.db.prepare('INSERT OR IGNORE INTO today_focus (key, started, kind, minutes, done, at) VALUES (?,?,?,?,?,?)').bind(key, started, c ? sortOf(c) : `card:${card!.board_id}`, minutes, Number(done), now),
    reg.db.prepare('DELETE FROM today_focus WHERE at < ?').bind(now - KEEP),
  ])
}

export async function toCard(reg: Registry, b: Record<string, unknown>) {
  if (!(await reg.enabled('kanban'))) throw new HttpError(403, 'module_off')
  const c = await find(reg, b.key)
  if (!c.canCard || typeof b.board !== 'string') throw bad()
  const title = c.title ?? attentionWords('en', c.code!, JSON.stringify(c.params))
  const prompt = c.kind === 'pr' ? c.href : ''
  const id = await createCard(reg, OWNER, b.board, { status: 'todo', title: title.slice(0, 200) || '—', prompt })
  // The card carries it from here.
  await reg.db.batch([mark(reg, c.key, 'done', '', { kind: c.kind, label: title.slice(0, 200) } satisfies Words)])
  return id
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

/** One stretch of days: meetings, cards that are due and what renews. Only what is already stored. */
async function days(reg: Registry, query: URLSearchParams): Promise<Calendar> {
  const now = reg.now()
  const from = query.get('from') ?? dayOf(now), n = Number(query.get('days') ?? 7)
  if (parse(from) === null || !Number.isInteger(n) || n < 1 || n > 42) throw bad()
  const to = addDays(from, n)
  const [off, cal, start, end] = await Promise.all([reg.disabled(), calendar(reg), reg.setting(startHour), reg.setting(endHour)])
  const [cards, renewals] = await reg.db.batch<any>([
    reg.db.prepare(`SELECT c.id, c.board_id, b.name AS board, c.title, c.due FROM cards c JOIN boards b ON b.id = c.board_id
      WHERE b.archived_at = 0 AND c.status <> 'done' AND c.due >= ? AND c.due < ? ORDER BY c.due, c.priority DESC LIMIT 300`).bind(from, to),
    reg.db.prepare('SELECT name, due, amount FROM renewals WHERE due >= ? AND due < ? ORDER BY due').bind(from, to),
  ])
  const { events, read, accounts: calendars, ...rest } = cal
  const due: Due[] = [
    ...(off.has('kanban') ? [] : (cards.results as CardRow[]).map((c): Due => ({ kind: 'card', day: c.due, title: c.title, context: c.board, href: `/kanban?b=${c.board_id}&c=${c.id}` }))),
    ...(off.has('renewal') ? [] : (renewals.results as { name: string; due: string; amount: string }[]).map((r): Due => ({ kind: 'renewal', day: r.due, title: r.name, context: r.amount, href: '/renewal' }))),
  ]
  const connectedIds = new Set(calendars.map((c) => c.id))
  return {
    now, day: dayOf(now), from, days: n,
    events: events.filter((e) => e.to > midnight(from) && e.from < midnight(to)),
    due, read, hours: [start, end], calendar: rest, calendars,
    free: await freeCalendars(reg, off, connectedIds),
  }
}

/** Meetings that begin soon across all connected calendars. */
async function reminders(reg: Registry, lang: 'en' | 'id'): Promise<Reminder[]> {
  const before = await reg.setting(remind)
  const rows = await calendarRows(reg)
  if (before === 'off' || !rows.length) return []
  const cal = await calendar(reg)
  const now = reg.now()
  const soon = cal.events.filter((e) => !e.allDay && !e.free && e.from > now && e.from - now <= before * 60)
  const w = (lang === 'id' ? kata : words).today.message
  const clock = (at: number) => new Date((at + 7 * 3600) * 1000).toISOString().slice(11, 16)
  const multi = rows.length > 1
  return soon.map((e) => ({
    key: `meeting:${e.from}:${sha256(multi && e.account ? `${e.account}:${e.title}` : e.title).slice(0, 12)}`,
    title: e.title || w.meeting,
    href: '/today?view=calendar',
    ttl: e.from - now,
    body: [
      w.starts.replace('{{time}}', clock(e.from)).replace('{{n}}', String(Math.ceil((e.from - now) / 60))),
      multi && e.accountName ? e.accountName : '',
      e.where ?? '',
      now - cal.ok_at > CALENDAR_OLD ? w.old.replace('{{time}}', clock(cal.ok_at)) : '',
    ].filter(Boolean).join('\n'),
  }))
}

async function pruneCache(reg: Registry, removeId: string) {
  const rows = await calendarRows(reg)
  if (!rows.length) {
    await reg.db.prepare("DELETE FROM source_state WHERE source = 'calendar'").run()
    return
  }
  const s = await reg.state(source)
  const cache = await stored(reg, s.payload, rows[0]?.connection, { ok_at: s.ok_at, tried_at: s.tried_at, error: s.error ?? '' })
  if (!cache) return
  delete cache.accounts[removeId]
  const sealed = await seal(reg.env, BOUND, PLACE, JSON.stringify(cache))
  await reg.db.prepare("UPDATE source_state SET payload = ? WHERE source = 'calendar'").bind(JSON.stringify(sealed)).run()
}

const reads: Read[] = [{ path: /^calendar$/, run: (reg, _, query) => days(reg, query) }]
const writes: Write[] = [
  { method: 'POST', path: /^marks$/, own: true, run: async (reg, _, req) => decide(reg, await body(req)) },
  { method: 'POST', path: /^card$/, own: true, run: async (reg, _, req) => json({ ok: true, id: await toCard(reg, await body(req)) }) },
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
  // Reading a calendar is a new permission, so it asks for the passkey. Adds to the unified calendar.
  { method: 'POST', path: /^calendar$/, own: true, lock: 'today.calendar', fresh: true, run: async (reg, _, req) => {
    const { connection, color } = await body(req)
    const c = typeof connection === 'string' ? await reg.db.prepare('SELECT id, url FROM connections WHERE id = ?').bind(connection).first<{ id: string; url: string }>() : null
    if (!c || appOf(c.url)?.id !== 'google-calendar') throw bad()
    const existing = await calendarRows(reg)
    if (!existing.some((r) => r.connection === c.id) && existing.length >= MAX_CALENDARS) throw new HttpError(409, 'calendar_too_many')
    const used = new Set(existing.map((r, i) => colorOf(r, i)))
    const picked = typeof color === 'number' && Number.isInteger(color) && color >= 0 && color < COLORS
      ? color
      : Array.from({ length: COLORS }, (_, i) => i).find((i) => !used.has(i)) ?? (existing.length % COLORS)
    await reg.db.batch([
      reg.db.prepare('INSERT OR IGNORE INTO today_calendar (connection, added_at) VALUES (?, ?)').bind(c.id, reg.now()),
      reg.db.prepare('INSERT OR REPLACE INTO today_calendar_color (connection, color) VALUES (?, ?)').bind(c.id, picked),
    ])
    return ok()
  } },
  { method: 'PATCH', path: new RegExp(`^calendar/${ID}$`), own: true, run: async (reg, [id], req) => {
    const { color } = await body(req)
    if (typeof color !== 'number' || !Number.isInteger(color) || color < 0 || color >= COLORS) throw bad()
    const exists = await reg.db.prepare('SELECT 1 FROM today_calendar WHERE connection = ?').bind(id).first()
    if (!exists) throw new HttpError(404, 'not_found')
    await reg.db.prepare('INSERT OR REPLACE INTO today_calendar_color (connection, color) VALUES (?, ?)').bind(id, color).run()
    return ok()
  } },
  { method: 'DELETE', path: new RegExp(`^calendar/${ID}$`), own: true, run: async (reg, [id]) => {
    const r = await reg.db.prepare('DELETE FROM today_calendar WHERE connection = ?').bind(id).run()
    if (r.meta.changes !== 1) throw new HttpError(404, 'not_found')
    await reg.db.prepare('DELETE FROM today_calendar_color WHERE connection = ?').bind(id).run()
    await pruneCache(reg, id)
    return ok()
  } },
  { method: 'DELETE', path: /^calendar$/, own: true, run: async (reg) => {
    await reg.db.batch([
      reg.db.prepare('DELETE FROM today_calendar'),
      reg.db.prepare('DELETE FROM today_calendar_color'),
      reg.db.prepare("DELETE FROM source_state WHERE source = 'calendar'"),
    ])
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
  const meetings = b.meetings.filter((e) => !e.allDay && !e.free).length
  const facts = [
    b.cal.state === 'live' ? w.meetings.replace('{{n}}', String(meetings)) : b.cal.state === 'none' ? '' : w.calendar,
    b.items.length > 3 ? w.more.replace('{{n}}', String(b.items.length - 3)) : '',
    b.plan.overflow.length ? w.over.replace('{{n}}', String(b.plan.overflow.length)) : '',
  ].filter(Boolean)
  return [`☀️ ${w.title}`, top.length ? top.join('\n') : w.clear, facts.join('\n'), `${reg.env.ORBIT_ORIGIN}/today`].filter(Boolean).join('\n\n')
}

/** Today for the desktop app: ranked and named, but never a word of a mail, and it is no visit of the page. */
export async function glance(reg: Registry, lang: 'en' | 'id') {
  const b = await build(reg)
  return {
    phase: b.phase, hours: b.hours, total: b.items.length, plan: b.plan, calendar: { state: b.cal.state, ok_at: b.cal.ok_at },
    problems: await problems(reg, b.off, b.cal.state),
    items: b.items.slice(0, GLANCE).map((i) => ({
      key: i.key, kind: i.kind, href: i.href, reasons: i.reasons, minutes: i.minutes, measured: !!i.measured, severity: i.severity, pinned: i.pinned, canDone: i.canDone, canCard: i.canCard,
      title: i.kind === 'mail' ? '' : i.title ?? attentionWords(lang, i.code!, JSON.stringify(i.params)), context: i.kind === 'mail' ? '' : i.context ?? '',
    })),
    // Also what begins within two hours, so that a meeting shortly after midnight is told in time.
    events: b.cal.events.filter((e) => e.to > midnight(b.today) && e.from < Math.max(midnight(addDays(b.today, 1)), b.now + 7200) && !e.allDay && !e.free).map((e) => ({ from: e.from, to: e.to, title: e.title, where: e.where ?? '', join: /^https:\/\//.test(e.join ?? '') ? e.join! : '' })),
    boards: b.boards,
  }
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
  reminders,
  settings: [startHour, endHour, cardMinutes, remind, useJev, morning],
}
