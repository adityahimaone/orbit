// The desktop app. It has no sign-in and no token of its own: it asks orbit-link on the same
// computer, which passes the question on over its connection. So a computer that is switched
// off, or that the owner did not allow, gets nothing. What needs a passkey in the browser is
// not here, with one exception: answering a run of the owner. Offered answers come with "act",
// the owner's own words are a step of their own, because they can tell an agent anything.
import { snoozeFor, title } from './alerts.ts'
import { deny, pending } from './approvals.ts'
import { record } from './audit.ts'
import { poke } from './board-hub.ts'
import { glance as appGlance } from './modules/apps.ts'
import { costs } from './modules/costs.ts'
import { glance as deviceGlance } from './modules/devices.ts'
import { createCard, OWNER } from './modules/kanban.ts'
import { decide, glance, timed, toCard } from './modules/today.ts'
import type { Registry } from './registry.ts'
import type { Asked } from './questions.ts'
import { answerRun, ended, overview, questions, stopRun } from './runs.ts'
import { itemPath } from '../../web/src/paths.ts'
import { HttpError } from './util.ts'

type Args = Record<string, unknown>
type Lang = 'en' | 'id'
export type DeskReply = { ok: true; result: unknown } | { ok: false; code: string }

const DAY = 86_400
/** A certificate that ends within this many days is worth a line. */
const CERT_DAYS = 14
/** For how long the end of a run is news. */
const NEWS = 1800
/** An unchanged Orbit is read again after this long, because time alone changes Today. */
const REREAD = 60
const CARD = /^c_[\w-]{11}$/
const invalid = () => new HttpError(400, 'invalid_input')

const text = (v: unknown, max: number) => {
  if (typeof v !== 'string' || v.length > max) throw invalid()
  return v
}
const cardOf = (v: unknown) => {
  if (typeof v !== 'string' || !CARD.test(v)) throw invalid()
  return v
}

async function hubPart(reg: Registry, off: Set<string>, lang: Lang) {
  const [open, v, a] = await Promise.all([reg.open(), off.has('devices') ? null : deviceGlance(reg), off.has('apps') ? null : appGlance(reg)]) as
    [Awaited<ReturnType<Registry['open']>>, { nodes: { name: string; online: boolean | null; disk_pct: number | null; host?: string }[]; sources: { state: string; ok_at: number }[] } | null, { monitors: { name: string; state: string; cert_expires: number | null }[]; sources: { state: string; ok_at: number }[] } | null]
  const soon = reg.now() + CERT_DAYS * DAY
  return {
    // The urgent ones first, so that none of them falls off the end.
    needs: [...open.filter((i) => i.severity === 'danger'), ...open.filter((i) => i.severity !== 'danger')].slice(0, 12).map((i) => ({ key: i.key, module: i.module, severity: i.severity, title: title(lang, i.code, JSON.stringify(i.params)), href: itemPath(i) })),
    problems: open.length, urgent: open.filter((i) => i.severity === 'danger').length,
    devices: v && { nodes: v.nodes.map((n) => ({ name: n.name, host: n.host ?? '', online: n.online, disk: n.disk_pct })), sources: v.sources.map((s) => ({ state: s.state, ok_at: s.ok_at })) },
    apps: a && {
      up: a.monitors.filter((m) => m.state === 'up' || m.state === 'degraded').length, down: a.monitors.filter((m) => m.state === 'down').length,
      unknown: a.monitors.filter((m) => m.state === 'unknown').length,
      certs: a.monitors.filter((m) => m.cert_expires && m.cert_expires < soon).map((m) => ({ name: m.name, at: m.cert_expires! })),
      sources: a.sources.map((s) => ({ state: s.state, ok_at: s.ok_at })),
    },
  }
}

async function agentsPart(reg: Registry, machine: string) {
  const [{ active, waiting }, asked] = [await overview(reg), await questions(reg)]
  return {
    asks: asked.questions.map((r) => ({
      run: r.id, card: r.card_id, board: r.board_id, title: r.title, harness: r.harness, at: r.ended_at, question: r.question.question, why: r.question.why ?? '',
      options: r.question.options, recommended: r.question.recommended ?? '', multiple: !!r.question.multiple, more: r.question.more?.length ?? 0, rest: r.question.more ?? [], interview: r.interview,
    })),
    active: active.map((r) => ({ run: r.id, card: r.card_id, board: r.board_id, title: r.title, harness: r.harness, state: r.state, at: r.created_at, machine: r.machine_name, here: r.machine === machine })),
    ended: (await ended(reg, reg.now() - NEWS)).map((r) => ({ run: r.id, card: r.card_id, board: r.board_id, title: r.title, harness: r.harness, state: r.state, at: r.ended_at })),
    reviews: waiting.filter((r) => r.status === 'review').length,
  }
}

/** Somebody who worked here this long ago still counts as here. */
const HERE = 600
/** How often it is written down that somebody works at a computer. */
const NOTED = 120
/** A notice that was dealt with is told to the others for this long. */
const ACKS = 2 * DAY

/**
 * Whether this computer should make itself heard: unless somebody worked at another one later.
 * Only a computer that says whether it is in use takes part.
 */
async function rings(reg: Registry, machine: string, active: unknown) {
  if (typeof active !== 'boolean') return true
  const now = reg.now()
  if (active) await reg.db.prepare('UPDATE machines SET active_at = ? WHERE id = ? AND active_at <= ?').bind(now, machine, now - NOTED).run()
  const other = await reg.db.prepare("SELECT id, active_at FROM machines WHERE enabled = 1 AND desk <> '' AND active_at > ? ORDER BY active_at DESC, id LIMIT 1").bind(now - HERE).first<{ id: string; active_at: number }>()
  return !other || other.id === machine || (active && other.active_at < now - NOTED)
}

/** Changes when another computer dealt with something or a message waits. Not part of `rev`, so no open page reads again for it. */
const mark = async (reg: Registry) => (await reg.db.prepare('SELECT MAX((SELECT COALESCE(MAX(at), 0) FROM desk_acks), (SELECT COALESCE(MAX(at), 0) FROM desk_messages)) AS n').first<{ n: number }>())!.n

async function state(reg: Registry, machine: string, access: string, a: Args) {
  const now = reg.now(), rev = await reg.rev()
  const ring = await rings(reg, machine, a.active), seen = await mark(reg)
  if (a.rev === rev && (a.mark ?? 0) === seen && typeof a.at === 'number' && now - a.at < REREAD) return { same: true, now, ...(typeof a.active === 'boolean' ? { rings: ring } : {}) }
  const lang: Lang = a.lang === 'id' ? 'id' : 'en'
  const off = await reg.disabled()
  return {
    now, rev, access, origin: reg.env.ORBIT_ORIGIN, rings: ring, mark: seen,
    acks: (await reg.db.prepare('SELECT id FROM desk_acks WHERE at > ? ORDER BY at DESC LIMIT 100').bind(now - ACKS).all<{ id: string }>()).results.map((r) => r.id),
    messages: (await reg.db.prepare("SELECT id, title, body FROM desk_messages WHERE at > ? AND machine IN ('', ?) ORDER BY id DESC LIMIT 5").bind(now - DAY, machine).all()).results,
    today: off.has('today') ? null : await glance(reg, lang),
    hub: await hubPart(reg, off, lang),
    approvals: await pending(reg),
    agents: off.has('kanban') ? null : await agentsPart(reg, machine),
  }
}

type Spent = { tokens: number; cost: number }

/** Tokens and cost of the coding assistants, summed over every computer. No names of computers, models or projects. */
export function spending(hosts: { rows: { day: string; tool: string; input: number; cache_read: number; cache_write: number; output: number; cost: number }[] }[], today: string) {
  const add = (to: Record<string, Spent>, key: string, tokens: number, cost: number) => {
    const at = (to[key] ??= { tokens: 0, cost: 0 })
    at.tokens += tokens
    at.cost += cost
  }
  const days: Record<string, Spent> = {}, tools: Record<string, Spent> = {}
  const since = new Date(Date.parse(`${today}T00:00:00Z`) - 29 * DAY * 1000).toISOString().slice(0, 10)
  for (const r of hosts.flatMap((h) => h.rows)) {
    if (r.day < since || r.day > today) continue
    const tokens = r.input + r.cache_read + r.cache_write + r.output
    add(days, r.day, tokens, r.cost)
    add(tools, r.tool, tokens, r.cost)
  }
  return {
    days: Object.entries(days).sort(([a], [b]) => a.localeCompare(b)).map(([day, v]) => ({ day, ...v })),
    tools: Object.entries(tools).sort(([, a], [, b]) => b.cost - a.cost || b.tokens - a.tokens).slice(0, 8).map(([tool, v]) => ({ tool, ...v })),
  }
}

async function usagePart(reg: Registry) {
  await need(reg, 'costs')
  const all = await costs.read!(reg) as { average: Record<string, number>; computers: Parameters<typeof spending>[0] }
  const today = new Date(reg.now() * 1000).toISOString().slice(0, 10)
  return { today, ...spending(all.computers, today), monthly: all.average }
}

type Answer = { options: string[]; words: string }

/** One answer of the app: options that were offered, and own words. */
function answerTo(q: Asked, v: unknown): Answer {
  const { options, words } = (v && typeof v === 'object' ? v : {}) as Args
  if (!Array.isArray(options) || new Set(options).size !== options.length || (options.length > 1 && !q.multiple) || !options.every((o) => q.options.includes(o))) throw invalid()
  return { options, words: text(words ?? '', 2000).trim() }
}

const need = async (reg: Registry, module: string) => { if (!(await reg.enabled(module))) throw new HttpError(403, 'module_off') }

/** Each write says what it is about for the audit log, before anything happens. */
const writes: Record<string, { module?: string; about: (a: Args) => string; run: (reg: Registry, a: Args, access: string) => Promise<unknown> }> = {
  mark: { module: 'today', about: (a) => `${text(a.action, 20)} ${text(a.key, 300)}`, run: (reg, a) => decide(reg, a) },
  snooze: {
    about: (a) => text(a.key, 300),
    run: async (reg, a) => { if (!(await reg.snooze(a.key as string, reg.now() + (await reg.setting(snoozeFor))))) throw new HttpError(404, 'not_found') },
  },
  focus: { module: 'today', about: (a) => `${Number(a.minutes)} min ${text(a.key, 300)}`, run: timed },
  tocard: { module: 'today', about: (a) => text(a.key, 300), run: async (reg, a) => ({ id: await toCard(reg, a) }) },
  // Only these fields: which harness works on it is chosen in the browser.
  card: {
    module: 'kanban', about: (a) => text(a.title, 200),
    run: async (reg, a) => ({ id: await createCard(reg, OWNER, text(a.board, 20), { status: 'todo', title: a.title, prompt: a.note ?? '', due: a.due ?? '', priority: a.priority ?? 0 }) }),
  },
  answer: {
    module: 'kanban', about: (a) => `${cardOf(a.card)}${Array.isArray(a.answers) && a.answers.some((x) => x?.words) ? ' own words' : ''}`,
    run: async (reg, a, access) => {
      const card = cardOf(a.card)
      const q = (await questions(reg)).questions.find((r) => r.card_id === card)
      // What was on screen is what gets answered.
      if (!q || q.id !== a.run) throw new HttpError(409, 'no_question')
      const all = [q.question, ...(q.question.more ?? [])]
      // Version 0.1 of the app sends the options of a single question.
      const answers = a.answers ?? [{ options: a.options }]
      if (!Array.isArray(answers) || answers.length !== all.length) throw invalid()
      const given = all.map((x, i) => answerTo(x, answers[i]))
      if (access !== 'words' && given.some((g) => g.words)) throw new HttpError(403, 'desk_no_words')
      // As the form in the browser puts it.
      return { id: await answerRun(reg, OWNER, card, { answers: given.map((g) => [g.options.join(', '), g.words].filter(Boolean).join('. ')), enough: a.enough === true && q.interview }) }
    },
  },
  // Only no. A yes needs the arguments in view and, for a dangerous tool, the passkey.
  deny: { module: 'tools', about: (a) => text(a.approval, 20), run: (reg, a) => deny(reg, a.approval) },
  stop: { module: 'kanban', about: (a) => cardOf(a.card), run: (reg, a) => stopRun(reg, OWNER, cardOf(a.card)) },
}

export async function desk(reg: Registry, machine: string, m: Record<string, unknown>): Promise<DeskReply> {
  try {
    const row = await reg.db.prepare('SELECT desk FROM machines WHERE id = ? AND enabled = 1').bind(machine).first<{ desk: string }>()
    if (!row?.desk) throw new HttpError(403, 'desk_off')
    await need(reg, 'tools')
    if (await reg.paused()) throw new HttpError(403, 'agents_paused')
    const args = (m.args && typeof m.args === 'object' ? m.args : {}) as Args
    if (m.op === 'state') return { ok: true, result: await state(reg, machine, row.desk, args) }
    if (m.op === 'usage') return { ok: true, result: await usagePart(reg) }
    // Closing a notice is not a change in Orbit: no audit entry, and no page has to read again.
    if (m.op === 'ack') {
      if (row.desk !== 'write' && row.desk !== 'words') throw new HttpError(403, 'desk_read_only')
      const id = text(args.id, 300)
      await reg.db.batch([
        reg.db.prepare('DELETE FROM desk_acks WHERE at < ?').bind(reg.now() - ACKS),
        reg.db.prepare('INSERT INTO desk_acks (id, at) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET at = excluded.at').bind(id, reg.now()),
      ])
      return { ok: true, result: {} }
    }
    const w = Object.hasOwn(writes, String(m.op)) ? writes[String(m.op)] : undefined
    if (!w) throw invalid()
    if (row.desk !== 'write' && row.desk !== 'words') throw new HttpError(403, 'desk_read_only')
    if (w.module) await need(reg, w.module)
    await record(reg.db, reg.now(), `desktop:${machine}`, `desk.${String(m.op)}`, w.about(args))
    const result = await w.run(reg, args, row.desk)
    for (const id of new Set([w.module ?? 'today', 'kanban'])) if (await reg.enabled(id)) await reg.settle(reg.module(id)!, 'user')
    await reg.changed()
    await poke(reg.env)
    return { ok: true, result: result instanceof Response ? {} : result ?? {} }
  } catch (e) {
    if (e instanceof HttpError) return { ok: false, code: e.message }
    console.error('desktop request failed', e)
    return { ok: false, code: 'internal' }
  }
}
