// Tools that run Orbit itself. Only an agent that the owner trusts sees them. None of them can
// give trust, make a token, loosen a rule, answer an approval with yes, or change the caller.
import { listAgents } from './agents.ts'
import { title } from './alerts.ts'
import { deny, pending } from './approvals.ts'
import { record } from './audit.ts'
import { matches, PATTERN } from '../../web/src/pattern.ts'
import type { Tool } from './builtin.ts'
import { ruleQuery, type Rule } from './rules.ts'
import { HttpError } from './util.ts'

const bad = () => new HttpError(400, 'invalid_input')
const text = (v: unknown, max: number) => {
  if (typeof v !== 'string' || !v.trim() || v.length > max) throw bad()
  return v.trim()
}
const ID = { id: { type: 'string', description: 'The id that the list returned.' } }

export const adminTools: Record<string, Tool> = {
  agents_list: { admin: true, description: 'The agents of the MCP hub: on or off, trusted, expiry, what they may reach and when they were last used. No tokens.', run: async (reg) => ({ agents: await listAgents(reg) }) },
  agent_set_enabled: { admin: true, writes: true, description: 'Switch another agent on or off. Off is its kill switch.', input: { ...ID, enabled: { type: 'boolean' } }, required: ['id', 'enabled'], run: async (reg, a, who) => {
    const id = text(a.id, 40)
    if (id === who || typeof a.enabled !== 'boolean') throw bad()
    await record(reg.db, reg.now(), `agent:${who}`, 'tools.agent_changed', `${id}: ${a.enabled ? 'on' : 'off'}`)
    const r = await reg.db.prepare('UPDATE agents SET enabled = ? WHERE id = ?').bind(a.enabled ? 1 : 0, id).run()
    if (r.meta.changes !== 1) throw new HttpError(404, 'not_found')
    if (!a.enabled) await reg.db.prepare('DELETE FROM approvals WHERE agent = ?').bind(id).run()
    return { ok: true }
  } },
  rules_list: { admin: true, description: 'Rules that hold for many tools at once.', run: async (reg) => ({ rules: (await ruleQuery(reg).all<Rule>()).results }) },
  rule_add: { admin: true, writes: true, description: 'Add a rule that makes tools stricter: "ask" or "block". Loosening and removing rules is the owner\'s alone, in Orbit.', input: { pattern: { type: 'string', description: '"server/tool" with * for any part, for example "github/delete_*".' }, policy: { type: 'string', enum: ['ask', 'block'] } }, required: ['pattern', 'policy'], run: async (reg, a, who) => {
    const p = text(a.pattern, 200), full = p.includes('/') ? p : `*/${p}`
    if (!PATTERN.test(full) || (a.policy !== 'ask' && a.policy !== 'block')) throw bad()
    const { results } = await ruleQuery(reg).all<Rule>()
    const old = results.find((r) => r.pattern === full)
    // Never from block back to ask.
    if (old?.policy === 'block') return { ok: true, policy: 'block' }
    if (!old && results.length >= 50) throw new HttpError(409, 'too_many_rules')
    await record(reg.db, reg.now(), `agent:${who}`, 'tools.pattern', `${full}: ${a.policy}`)
    await reg.db.prepare('INSERT INTO tool_rules VALUES (?,?,?) ON CONFLICT(pattern) DO UPDATE SET policy = excluded.policy').bind(full, a.policy, reg.now()).run()
    return { ok: true, policy: a.policy, covers_yourself: matches(full, 'orbit/rule_add') }
  } },
  approvals_list: { admin: true, description: 'Calls of agents that wait for the owner.', run: async (reg) => ({ approvals: await pending(reg) }) },
  approval_deny: { admin: true, writes: true, description: 'Say no to a waiting call. Saying yes is the owner\'s alone.', input: ID, required: ['id'], run: async (reg, a, who) => {
    await record(reg.db, reg.now(), `agent:${who}`, 'tools.approval_denied', text(a.id, 20))
    await deny(reg, a.id)
    return { ok: true }
  } },
  notifications_list: { admin: true, description: 'Open alerts of Orbit, as the bell shows them.', run: async (reg) => ({ alerts: (await reg.open()).map((i) => ({ key: i.key, module: i.module, severity: i.severity, title: title('en', i.code, JSON.stringify(i.params)) })) }) },
  notification_snooze: { admin: true, writes: true, description: 'Put one alert off for some hours.', input: { key: { type: 'string' }, hours: { type: 'integer', minimum: 1, maximum: 168 } }, required: ['key', 'hours'], run: async (reg, a) => {
    if (!Number.isInteger(a.hours) || (a.hours as number) < 1 || (a.hours as number) > 168) throw bad()
    if (!(await reg.snooze(text(a.key, 300), reg.now() + (a.hours as number) * 3600))) throw new HttpError(404, 'not_found')
    await reg.changed()
    return { ok: true }
  } },
  desktop_computers: { admin: true, description: 'Computers whose desktop app Orbit can reach, and when somebody last worked there.', run: async (reg) => ({
    computers: (await reg.db.prepare("SELECT id, name, desk AS access, seen_at, active_at FROM machines WHERE enabled = 1 AND desk <> '' ORDER BY name").all()).results,
  }) },
  desktop_notify: { admin: true, writes: true, description: 'Show a notification in the desktop app on one computer or on all. It arrives within about a minute. Never put secrets in it.', input: { title: { type: 'string' }, body: { type: 'string' }, computer: { type: 'string', description: 'The id that desktop_computers returned. Empty: all.' } }, required: ['title'], run: async (reg, a, who) => {
    const title_ = text(a.title, 80), body = a.body === undefined || a.body === '' ? '' : text(a.body, 300), machine = a.computer ? text(a.computer, 40) : ''
    await record(reg.db, reg.now(), `agent:${who}`, 'desk.notify', machine || 'all')
    await reg.db.batch([
      reg.db.prepare('DELETE FROM desk_messages WHERE at < ?').bind(reg.now() - 86400),
      reg.db.prepare('INSERT INTO desk_messages (at, machine, title, body) VALUES (?,?,?,?)').bind(reg.now(), machine, title_, body),
    ])
    return { ok: true }
  } },
}
