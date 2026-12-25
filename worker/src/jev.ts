// The only code that calls TypeSafe. Every request names who asked and what for, stays under
// the daily caps, and is written down without the text that was judged.
import { demoMode, type Env } from './env.ts'
import { today } from './modules/renewal.ts'
import type { Registry } from './registry.ts'
import { choice } from './settings.ts'
import { CutOff } from './upstreams.ts'
import { HttpError } from './util.ts'

export const API = 'https://api.typesafe.ai'
/** A fixed version, so that answers do not change when TypeSafe moves an alias. Long-term support until 2028-12. */
export const MODEL = 'jev-1.16.0'
/** US dollars per million input tokens, list price on 2026-12-25. Output is free. */
export const PRICE = 0.042

export const callCap = choice('modules.jev.calls', { options: [100, 500, 2000, 10000], default: 500, unit: 'count', safer: 'first' })
export const tokenCap = choice('modules.jev.tokens', { options: [100_000, 1_000_000, 5_000_000], default: 1_000_000, unit: 'count', safer: 'first' })
/** Answers below this confidence are not trusted on their own. */
export const sure = choice('modules.jev.sure', { options: [70, 80, 90, 95], default: 80, unit: 'percent' })

export type Question =
  | { type: 'choice'; instructions?: string; criteria: Record<string, string> }
  | { type: 'score'; instructions?: string; criteria: string[] }
  | { type: 'noul'; instructions?: string }
export type Answer =
  | { type: 'choice'; choice: string; confidence: number; probabilities: Record<string, number> }
  | { type: 'score'; score: number; confidence: number; probabilities: Record<string, number> }
  | { type: 'noul'; noul: number }
export type Ask = { caller: string; feature: 'playground' | 'mcp' | 'mail' | 'today' | 'security'; state: string; questions: Record<string, Question> }
export type Reply = { answers: Record<string, Answer>; tokens: number }

const MAX_STATE = 8000
const MAX_QUESTIONS = 10
const NAME = /^[a-z0-9_]{1,40}$/i

export const hasKey = (env: Env) => !!env.ORBIT_JEV_KEY?.trim()

const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max

/** Checks what a person or an agent typed, before it costs anything. */
export function parse(state: unknown, questions: unknown): Pick<Ask, 'state' | 'questions'> {
  const bad = new HttpError(400, 'invalid_input')
  if (!text(state, MAX_STATE) || !state.trim() || !questions || typeof questions !== 'object' || Array.isArray(questions)) throw bad
  const entries = Object.entries(questions as Record<string, unknown>)
  if (!entries.length || entries.length > MAX_QUESTIONS) throw bad
  const out: Record<string, Question> = {}
  for (const [name, raw] of entries) {
    const q = (raw ?? {}) as { type?: unknown; instructions?: unknown; criteria?: unknown }
    if (!NAME.test(name) || (q.instructions !== undefined && !text(q.instructions, 500))) throw bad
    const instructions = q.instructions ? { instructions: q.instructions as string } : {}
    if (q.type === 'noul') out[name] = { type: 'noul', ...instructions }
    else if (q.type === 'score') {
      const c = q.criteria
      if (!Array.isArray(c) || c.length < 2 || c.length > 10 || !c.every((l) => text(l, 200) && l)) throw bad
      out[name] = { type: 'score', ...instructions, criteria: c }
    } else if (q.type === 'choice') {
      const c = Object.entries((q.criteria && typeof q.criteria === 'object' ? q.criteria : {}) as Record<string, unknown>)
      if (c.length < 2 || c.length > 20 || !c.every(([k, v]) => NAME.test(k) && text(v, 200))) throw bad
      out[name] = { type: 'choice', ...instructions, criteria: Object.fromEntries(c) as Record<string, string> }
    } else throw bad
  }
  return { state, questions: out }
}

export const confidenceOf = (a: Answer) => (a.type === 'noul' ? Math.max(a.noul, 1 - a.noul) : a.confidence)

export async function usedToday(reg: Registry) {
  const r = await reg.db.prepare('SELECT COALESCE(SUM(calls),0) AS calls, COALESCE(SUM(tokens_in),0) AS tokens FROM jev_days WHERE day = ?').bind(today(reg.now())).first<{ calls: number; tokens: number }>()
  return r!
}

function demoAnswers(questions: Ask['questions']): Record<string, Answer> {
  return Object.fromEntries(Object.entries(questions).map(([name, q], i): [string, Answer] => {
    if (q.type === 'noul') return [name, { type: 'noul', noul: 0.93 }]
    if (q.type === 'score') return [name, { type: 'score', score: q.criteria.length - 1.2, confidence: 0.86, probabilities: Object.fromEntries(q.criteria.map((_, k) => [String(k), k === q.criteria.length - 1 ? 0.8 : 0.2 / (q.criteria.length - 1)])) }]
    const names = Object.keys(q.criteria)
    const confidence = i ? 0.64 : 0.91
    return [name, { type: 'choice', choice: names[0], confidence, probabilities: Object.fromEntries(names.map((n, k) => [n, k ? (1 - confidence) / (names.length - 1) : confidence])) }]
  }))
}

async function send(reg: Registry, body: string): Promise<{ answers: Record<string, Answer>; usage: { input_tokens: number; output_tokens: number }; model: string }> {
  let res: Response
  try {
    res = await reg.upstreams.run('typesafe', () => reg.deps.fetch(`${API}/v1/systemone`, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(15_000),
      headers: { Authorization: `Bearer ${reg.env.ORBIT_JEV_KEY!.trim()}`, 'Content-Type': 'application/json' }, body,
    }))
  } catch (e) {
    if (e instanceof CutOff) throw new HttpError(503, 'jev_cut_off')
    throw new HttpError(502, 'jev_unreachable')
  }
  if (res.status === 401) throw new HttpError(502, 'jev_refused')
  if (res.status === 429 || res.status === 529) throw new HttpError(429, 'jev_busy')
  if (res.status !== 200) throw new HttpError(502, 'jev_failed')
  const out = (await res.json().catch(() => null)) as Awaited<ReturnType<typeof send>> | null
  if (!out?.answers || !out.usage) throw new HttpError(502, 'jev_failed')
  return out
}

/** Writes the call and adds it to the day. A failed call counts too: it may have cost something. */
async function record(reg: Registry, ask: Ask, r: { model: string; ms: number; outcome: string; tokensIn: number; tokensOut: number; answers: Record<string, Answer> }) {
  const at = reg.now()
  const all = Object.values(r.answers)
  const lowest = all.length ? Math.min(...all.map(confidenceOf)) : null
  const low = lowest !== null && lowest * 100 < (await reg.setting(sure)) ? 1 : 0
  await reg.db.batch([
    reg.db.prepare('INSERT INTO jev_calls (at, caller, feature, model, questions, tokens_in, tokens_out, ms, outcome, answers, confidence_min) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .bind(at, ask.caller, ask.feature, r.model, Object.keys(ask.questions).length, r.tokensIn, r.tokensOut, r.ms, r.outcome, JSON.stringify(r.answers), lowest),
    reg.db.prepare(`INSERT INTO jev_days VALUES (?1,?2,1,?3,?4,?5) ON CONFLICT(day, feature) DO UPDATE SET
      calls = calls + 1, errors = errors + ?3, tokens_in = tokens_in + ?4, low = low + ?5`).bind(today(at), ask.feature, r.outcome === 'ok' ? 0 : 1, r.tokensIn, low),
  ])
}

export async function askJev(reg: Registry, ask: Ask): Promise<Reply> {
  if (!(await reg.enabled('jev'))) throw new HttpError(403, 'module_off')
  const demo = demoMode(reg.env)
  if (!demo && !hasKey(reg.env)) throw new HttpError(409, 'jev_no_key')
  const used = await usedToday(reg)
  if (used.calls >= (await reg.setting(callCap)) || used.tokens >= (await reg.setting(tokenCap))) throw new HttpError(429, 'jev_cap')
  const body = JSON.stringify({ model: MODEL, state: ask.state, questions: ask.questions })
  const start = reg.deps.now()
  const base = { model: MODEL, tokensIn: 0, tokensOut: 0, answers: {} }
  try {
    const out = demo ? { model: MODEL, answers: demoAnswers(ask.questions), usage: { input_tokens: Math.ceil(body.length / 4), output_tokens: 0 } } : await send(reg, body)
    // Only what was asked, so that nothing else the service says ends up in the log.
    const answers: Record<string, Answer> = {}
    for (const name of Object.keys(ask.questions)) {
      const a = out.answers[name] as (Answer & { legend?: unknown }) | undefined
      if (!a) continue
      const { legend: _, ...rest } = a
      answers[name] = { ...rest, type: ask.questions[name].type } as Answer
    }
    const tokens = Number(out.usage.input_tokens) || 0
    await record(reg, ask, { model: String(out.model), ms: reg.deps.now() - start, outcome: 'ok', tokensIn: tokens, tokensOut: Number(out.usage.output_tokens) || 0, answers })
    return { answers, tokens }
  } catch (e) {
    await record(reg, ask, { ...base, ms: reg.deps.now() - start, outcome: e instanceof HttpError ? e.message : 'jev_failed' })
    throw e
  }
}
