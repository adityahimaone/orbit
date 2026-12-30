// Rules for many tools at once. The strictest match wins, so a pattern can never loosen
// what the owner decided for one tool, and it never loosens a tool that changed.
import { matches, PATTERN } from '../../web/src/pattern.ts'
import { record } from './audit.ts'
import type { Registry, Write } from './registry.ts'
import { body, HttpError, json } from './util.ts'

export type Rule = { pattern: string; policy: 'allow' | 'ask' | 'block' }
const MAX_RULES = 50

const RANK = { allow: 0, ask: 1, block: 2 }
/** The strictest rule for a tool, if any matches. */
export const strictest = (rules: Rule[], path: string) => rules.filter((r) => matches(r.pattern, path)).sort((a, b) => RANK[b.policy] - RANK[a.policy])[0] as Rule | undefined

export const ruleQuery = (reg: Registry) => reg.db.prepare('SELECT pattern, policy FROM tool_rules ORDER BY pattern')

async function pattern(req: Request) {
  const b = await body(req)
  const p = typeof b.pattern === 'string' ? b.pattern.trim() : ''
  // A tool name alone means that tool on every server.
  const full = p.includes('/') ? p : `*/${p}`
  if (!PATTERN.test(full)) throw new HttpError(400, 'invalid_pattern')
  return { full, policy: b.policy }
}

export const ruleWrites: Write[] = [
  // It also decides for tools that do not exist yet, so it asks for the passkey again.
  { method: 'POST', path: /^rules$/, own: true, lock: 'tools.rules', fresh: true, run: async (reg, _, req) => {
    const { full, policy } = await pattern(req)
    if (!['allow', 'ask', 'block'].includes(policy as string)) throw new HttpError(400, 'invalid_input')
    const { results } = await ruleQuery(reg).all<Rule>()
    if (results.length >= MAX_RULES && !results.some((r) => r.pattern === full)) throw new HttpError(409, 'too_many_rules')
    await record(reg.db, reg.now(), 'owner', 'tools.pattern', `${full}: ${policy}`)
    await reg.db.prepare('INSERT INTO tool_rules VALUES (?,?,?) ON CONFLICT(pattern) DO UPDATE SET policy = excluded.policy').bind(full, policy, reg.now()).run()
    return json({ ok: true })
  } },
  { method: 'POST', path: /^rules\/remove$/, own: true, lock: 'tools.rules', fresh: true, run: async (reg, _, req) => {
    const { full } = await pattern(req)
    await record(reg.db, reg.now(), 'owner', 'tools.pattern_removed', full)
    const r = await reg.db.prepare('DELETE FROM tool_rules WHERE pattern = ?').bind(full).run()
    if (r.meta.changes !== 1) throw new HttpError(404, 'not_found')
    return json({ ok: true })
  } },
]
