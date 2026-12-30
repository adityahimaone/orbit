// Connecting an app on a computer that runs Orbit Link (ezlink, see docs/ezlink.md): the owner's
// side. What the app itself sends is checked in paired-hub.ts. Kept apart because hub.ts
// imports the modules, which import this file.
import { APP_LINK_VERSION, presetOf } from '../../web/src/appPresets.ts'
import { record } from './audit.ts'
import type { Answer } from './link.ts'
import type { Registry, Write } from './registry.ts'
import { body, HttpError, json, SELF, sha256, token } from './util.ts'

const MAX_AGENTS = 20
const PROBE_MS = 30_000

const stub = (reg: Registry, id: string) => reg.env.LINK?.get(reg.env.LINK.idFromName(id))

/** The first array in a tool's answer, such as the boards, so that the proof can say how many. */
function counted(text: unknown) {
  if (typeof text !== 'string') return undefined
  try { return Object.values(JSON.parse(text) as object).find(Array.isArray)?.length } catch { return undefined }
}

/** Asks the computer to call the proof tool the way the app will. */
async function probe(reg: Registry, agent: string) {
  const link = await reg.db.prepare('SELECT machine, app, proof FROM app_links WHERE agent = ?').bind(agent).first<{ machine: string; app: string; proof: string }>()
  if (!link) throw new HttpError(404, 'not_found')
  const started = reg.deps.now()
  const res = await stub(reg, link.machine)?.fetch('https://link/probe', { method: 'POST', body: JSON.stringify({ app: link.app, tool: link.proof, ms: PROBE_MS }) })
  const a: Answer = res ? await res.json<Answer>() : { type: 'error', code: 'machine_offline' }
  if (a.type !== 'result') {
    // Offline is not a fault of the connection: the computer is asked again when it comes back.
    if (a.code !== 'machine_offline') await reg.db.prepare('UPDATE app_links SET error = ?, error_at = ? WHERE agent = ?').bind(code(a.code), reg.now(), agent).run()
    return { ok: false, code: code(a.code), tool: link.proof }
  }
  return { ok: true, tool: link.proof, ms: reg.deps.now() - started, count: counted((a.result as { text?: unknown }).text) }
}

const CODES = new Set(['machine_offline', 'link_lost', 'no_answer', 'access_refused', 'tool_failed', 'tool_blocked', 'refused'])
const code = (v: string) => (CODES.has(v) ? v : 'failed')

const slug = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')

/** The owner's passkey covers this: unreviewed, read-only tools of Orbit itself start to run without asking. */
async function allowPreset(reg: Registry, connection: string, names: readonly string[]) {
  const { results } = await reg.db.prepare('SELECT name, definition, approved FROM tools WHERE connection = ? AND gone = 0 AND name IN (SELECT value FROM json_each(?))')
    .bind(connection, JSON.stringify(names)).all<{ name: string; definition: string; approved: string | null }>()
  if (results.length !== names.length) throw new HttpError(409, 'orbit_tools_missing')
  const fresh = results.filter((t) => t.approved === null && JSON.parse(t.definition).annotations?.readOnlyHint === true).map((t) => t.name)
  if (!fresh.length) return
  await record(reg.db, reg.now(), 'owner', 'tools.rule', `${connection}: allow: ${fresh.join(', ')}`)
  await reg.db.prepare("UPDATE tools SET policy = 'allow', approved = definition WHERE connection = ? AND approved IS NULL AND name IN (SELECT value FROM json_each(?))").bind(connection, JSON.stringify(fresh)).run()
}

const ID = '([a-z0-9][a-z0-9-]{0,39})'

export const pairedWrites: Write[] = [
  { method: 'POST', path: /^apps$/, own: true, lock: 'tools.agents', fresh: true, run: async (reg, _, req) => {
    const b = await body(req)
    const preset = typeof b.app === 'string' ? presetOf(b.app) : undefined
    if (!preset || typeof b.machine !== 'string') throw new HttpError(400, 'invalid_input')
    const machine = await reg.db.prepare('SELECT id, name, enabled, version FROM machines WHERE id = ?').bind(b.machine).first<{ id: string; name: string; enabled: number; version: string }>()
    if (!machine?.enabled) throw new HttpError(404, 'not_found')
    if (!(Number(machine.version) >= APP_LINK_VERSION)) throw new HttpError(409, 'link_old')
    const orbit = await reg.db.prepare('SELECT id FROM connections WHERE url = ? AND enabled = 1').bind(SELF).first<{ id: string }>()
    if (!orbit) throw new HttpError(409, 'orbit_tools_missing')
    const before = await reg.db.prepare('SELECT agent FROM app_links WHERE machine = ? AND app = ?').bind(machine.id, preset.id).first<{ agent: string }>()
    if (before) {
      // The same app again: it keeps what the owner changed since, and works again.
      await allowPreset(reg, orbit.id, preset.tools)
      await record(reg.db, reg.now(), 'owner', 'tools.app_connected', before.agent)
      await reg.db.batch([
        reg.db.prepare('UPDATE agents SET enabled = 1, expires_at = NULL WHERE id = ?').bind(before.agent),
        reg.db.prepare("UPDATE app_links SET ok_at = 0, error = '' WHERE agent = ?").bind(before.agent),
      ])
      return json({ ok: true, id: before.agent, probe: await probe(reg, before.agent) })
    }
    const { results } = await reg.db.prepare('SELECT id, name FROM agents').all<{ id: string; name: string }>()
    if (results.length >= MAX_AGENTS) throw new HttpError(409, 'too_many_agents')
    const base = slug(`${preset.id}-${machine.id}`).slice(0, 36)
    let id = base
    for (let n = 2; results.some((a) => a.id === id); n++) id = `${base}-${n}`
    const name = `${preset.name} on ${machine.name}`.slice(0, 40)
    await allowPreset(reg, orbit.id, preset.tools)
    await record(reg.db, reg.now(), 'owner', 'tools.app_connected', id)
    const only = preset.tools.map((t) => `${orbit.id}/${t}`)
    await reg.db.batch([
      // Nobody is ever told the token behind this hash, so /mcp has no way in for this agent.
      reg.db.prepare("INSERT INTO agents (id, name, client, token_hash, connections, only_tools, cautious, enabled, created_at) VALUES (?,?,'other',?,?,?,1,1,?)").bind(id, name, sha256(token()), JSON.stringify([orbit.id]), JSON.stringify(only), reg.now()),
      reg.db.prepare('INSERT INTO app_links (agent, machine, app, proof, created_at) VALUES (?,?,?,?,?)').bind(id, machine.id, preset.id, `${orbit.id}/${preset.proof}`, reg.now()),
    ])
    return json({ ok: true, id, probe: await probe(reg, id) })
  } },
  // Reads only, so it needs no passkey.
  { method: 'POST', path: new RegExp(`^apps/${ID}/test$`), own: true, run: async (reg, [id]) => json({ ok: true, probe: await probe(reg, id) }) },
]

