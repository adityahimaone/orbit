// The skill library. The owner writes or imports a skill; agents only read it.
import { MAX_SKILL, parseSkill, SECRET, SKILL_NAME } from '../../web/src/skill.ts'
import { authAgent } from './agent.ts'
import { record } from './audit.ts'
import type { Read, Registry, Write } from './registry.ts'
import { body, HttpError, json, sha256 } from './util.ts'

type Row = { name: string; description: string; body: string; enabled: number; source: string; updated_at: number }
const MAX_SKILLS = 100
const NAME = '([a-z0-9][a-z0-9-]{0,63})'

export const listSkills = async (reg: Registry, all = false) =>
  (await reg.db.prepare(`SELECT name, description, enabled, source, updated_at, LENGTH(body) AS size FROM skills ${all ? '' : 'WHERE enabled = 1'} ORDER BY name`).all<Omit<Row, 'body'> & { size: number }>()).results
    .map((s) => ({ ...s, enabled: !!s.enabled }))

export const readSkill = (reg: Registry, name: unknown) => reg.db.prepare('SELECT * FROM skills WHERE name = ? AND enabled = 1').bind(String(name)).first<Row>()

/** Only public files on GitHub, so that this can not be used to reach other places. */
export function rawGithub(v: unknown) {
  let u: URL
  try { u = new URL(String(v)) } catch { return null }
  const path = u.hostname === 'github.com' ? /^\/([\w.-]+\/[\w.-]+)\/(?:blob|raw)\/(.+)$/.exec(u.pathname) : null
  if (path) return `https://raw.githubusercontent.com/${path[1]}/${path[2]}`
  return u.protocol === 'https:' && u.hostname === 'raw.githubusercontent.com' && !u.username && !u.port ? `https://raw.githubusercontent.com${u.pathname}` : null
}

/** The library for the owner's own computers, where `orbit-link skills` writes the files. */
export async function sendSkills(reg: Registry, req: Request) {
  const id = await authAgent(reg, req, 'skills')
  if (!(await reg.enabled('tools'))) throw new HttpError(403, 'module_off')
  const { results } = await reg.db.prepare('SELECT name, description, body FROM skills WHERE enabled = 1 ORDER BY name').all()
  await reg.db.prepare('UPDATE agent_tokens SET used_at = ? WHERE id = ?').bind(reg.now(), id).run()
  return json({ skills: results })
}

export const skillReads: Read[] = [
  { path: /^skills$/, run: async (reg) => ({ skills: await listSkills(reg, true), max: MAX_SKILLS }) },
  { path: new RegExp(`^skills/${NAME}$`), run: async (reg, [name]) => {
    const s = await reg.db.prepare('SELECT * FROM skills WHERE name = ?').bind(name).first<Row>()
    if (!s) throw new HttpError(404, 'not_found')
    return { ...s, enabled: !!s.enabled }
  } },
]

export const skillWrites: Write[] = [
  // Only fetches the text. The owner reads it before it is saved.
  { method: 'POST', path: /^skills\/fetch$/, own: true, run: async (reg, _, req) => {
    const url = rawGithub((await body(req)).url)
    if (!url) throw new HttpError(400, 'github_only')
    let text: string
    try {
      const res = await reg.deps.fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(10_000) })
      if (res.status !== 200 || Number(res.headers.get('Content-Length')) > MAX_SKILL * 4) throw new Error()
      text = await res.text()
    } catch {
      throw new HttpError(502, 'no_answer')
    }
    if (text.length > MAX_SKILL) throw new HttpError(400, 'skill_too_long')
    return json({ ...parseSkill(text), source: url })
  } },
  { method: 'PUT', path: new RegExp(`^skills/${NAME}$`), own: true, run: async (reg, [name], req) => {
    const b = await body(req, MAX_SKILL * 4)
    const text = typeof b.body === 'string' ? b.body.trim() : '', about = typeof b.description === 'string' ? b.description.trim() : ''
    const source = b.source ? rawGithub(b.source) : ''
    if (!SKILL_NAME.test(name) || !text || !about || about.length > 1024 || typeof b.enabled !== 'boolean' || source === null) throw new HttpError(400, 'invalid_input')
    if (text.length > MAX_SKILL) throw new HttpError(400, 'skill_too_long')
    if (SECRET.test(text) || SECRET.test(about)) throw new HttpError(400, 'looks_like_secret')
    const n = await reg.db.prepare('SELECT COUNT(*) AS n, SUM(name = ?) AS mine FROM skills').bind(name).first<{ n: number; mine: number | null }>()
    // A new skill must not replace a skill that is already there.
    if (n!.mine && b.create === true) throw new HttpError(409, 'name_taken')
    if (!n!.mine && n!.n >= MAX_SKILLS) throw new HttpError(409, 'too_many_skills')
    await record(reg.db, reg.now(), 'owner', 'tools.skill_saved', `${name} ${sha256(text).slice(0, 12)}${b.enabled ? '' : ', off'}`)
    await reg.db.prepare(`INSERT INTO skills VALUES (?,?,?,?,?,?) ON CONFLICT(name) DO UPDATE SET description = excluded.description, body = excluded.body, enabled = excluded.enabled, source = excluded.source, updated_at = excluded.updated_at`)
      .bind(name, about, text, b.enabled ? 1 : 0, source, reg.now()).run()
    return json({ ok: true })
  } },
  { method: 'DELETE', path: new RegExp(`^skills/${NAME}$`), own: true, run: async (reg, [name]) => {
    await record(reg.db, reg.now(), 'owner', 'tools.skill_removed', name)
    const r = await reg.db.prepare('DELETE FROM skills WHERE name = ?').bind(name).run()
    if (r.meta.changes !== 1) throw new HttpError(404, 'not_found')
    return json({ ok: true })
  } },
]
