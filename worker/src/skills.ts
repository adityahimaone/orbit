// The skill library. The owner writes or imports a skill; agents only read it.
import { MAX_SKILL, parseSkill, SECRET, SKILL_NAME } from '../../web/src/skill.ts'
import { authAgent } from './agent.ts'
import { record } from './audit.ts'
import type { Read, Registry, Write } from './registry.ts'
import { body, HttpError, json, sha256 } from './util.ts'

type Row = { name: string; description: string; body: string; enabled: number; source: string; updated_at: number }
export const MAX_SKILLS = 200
const NAME = '([a-z0-9][a-z0-9-]{0,63})'

export const listSkills = async (reg: Registry, all = false) =>
  (await reg.db.prepare(`SELECT name, description, enabled, source, updated_at, LENGTH(body) AS size, (SELECT COUNT(*) FROM skill_files WHERE skill = name) AS files FROM skills ${all ? '' : 'WHERE enabled = 1'} ORDER BY name`).all<Omit<Row, 'body'> & { size: number; files: number }>()).results
    .map((s) => ({ ...s, enabled: !!s.enabled }))

const filesOf = async (reg: Registry, name: string) => (await reg.db.prepare('SELECT path, LENGTH(text) AS size FROM skill_files WHERE skill = ? ORDER BY path').bind(name).all<{ path: string; size: number }>()).results

/** For agents. The instructions name the other files, so an agent has to know that it can read them. */
export async function readSkill(reg: Registry, name: unknown) {
  const s = await reg.db.prepare('SELECT * FROM skills WHERE name = ? AND enabled = 1').bind(String(name)).first<Row>()
  const files = s ? await filesOf(reg, s.name) : []
  return s && { ...s, body: files.length ? `${s.body}\n\n---\nThis skill has more files. Read one with the Orbit tool read_skill_file (name "${s.name}"): ${files.map((f) => f.path).join(', ')}` : s.body }
}

export const readSkillFile = async (reg: Registry, name: unknown, path: unknown) =>
  (await reg.db.prepare('SELECT f.text FROM skill_files f JOIN skills s ON s.name = f.skill WHERE s.enabled = 1 AND f.skill = ? AND f.path = ?').bind(String(name), String(path)).first<{ text: string }>())?.text ?? null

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
  const [skills, files] = await reg.db.batch<any>([
    reg.db.prepare('SELECT name, description, body FROM skills WHERE enabled = 1 ORDER BY name'),
    reg.db.prepare('SELECT f.skill, f.path, f.hash FROM skill_files f JOIN skills s ON s.name = f.skill WHERE s.enabled = 1 ORDER BY f.path'),
  ])
  const more = Map.groupBy(files.results as { skill: string; path: string; hash: string }[], (f) => f.skill)
  await reg.db.prepare('UPDATE agent_tokens SET used_at = ? WHERE id = ?').bind(reg.now(), id).run()
  // Only the checksums of the other files. The computer asks for the text of a skill that differs.
  return json({ skills: skills.results.map((s: { name: string }) => ({ ...s, ...(more.has(s.name) ? { files: more.get(s.name)!.map(({ path, hash }) => ({ path, hash })) } : {}) })) })
}

export async function sendSkillFiles(reg: Registry, req: Request, name: string) {
  await authAgent(reg, req, 'skills')
  if (!(await reg.enabled('tools'))) throw new HttpError(403, 'module_off')
  return json({ files: (await reg.db.prepare('SELECT f.path, f.text FROM skill_files f JOIN skills s ON s.name = f.skill WHERE s.enabled = 1 AND f.skill = ? ORDER BY f.path').bind(name).all()).results })
}

export const skillReads: Read[] = [
  { path: /^skills$/, run: async (reg) => ({ skills: await listSkills(reg, true), max: MAX_SKILLS }) },
  { path: new RegExp(`^skills/${NAME}$`), run: async (reg, [name]) => {
    const s = await reg.db.prepare('SELECT * FROM skills WHERE name = ?').bind(name).first<Row>()
    if (!s) throw new HttpError(404, 'not_found')
    return { ...s, enabled: !!s.enabled, files: await filesOf(reg, name) }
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
    const old = await reg.db.prepare('SELECT source FROM skills WHERE name = ?').bind(name).first<{ source: string }>()
    // An imported skill names a repository instead of a file, and an edit keeps that.
    const source = !b.source ? '' : b.source === old?.source ? old.source : rawGithub(b.source)
    if (!SKILL_NAME.test(name) || !text || !about || about.length > 1024 || typeof b.enabled !== 'boolean' || source === null) throw new HttpError(400, 'invalid_input')
    if (text.length > MAX_SKILL) throw new HttpError(400, 'skill_too_long')
    if (SECRET.test(text) || SECRET.test(about)) throw new HttpError(400, 'looks_like_secret')
    const n = await reg.db.prepare('SELECT COUNT(*) AS n, SUM(name = ?) AS mine FROM skills').bind(name).first<{ n: number; mine: number | null }>()
    // A new skill must not replace a skill that is already there.
    if (n!.mine && b.create === true) throw new HttpError(409, 'name_taken')
    if (!n!.mine && n!.n >= MAX_SKILLS) throw new HttpError(409, 'too_many_skills')
    await record(reg.db, reg.now(), 'owner', 'tools.skill_saved', `${name} ${sha256(text).slice(0, 12)}${b.enabled ? '' : ', off'}`)
    await reg.db.prepare(`INSERT INTO skills (name, description, body, enabled, source, updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT(name) DO UPDATE SET description = excluded.description, body = excluded.body, enabled = excluded.enabled, source = excluded.source, updated_at = excluded.updated_at`)
      .bind(name, about, text, b.enabled ? 1 : 0, source, reg.now()).run()
    return json({ ok: true })
  } },
  { method: 'DELETE', path: new RegExp(`^skills/${NAME}$`), own: true, run: async (reg, [name]) => {
    await record(reg.db, reg.now(), 'owner', 'tools.skill_removed', name)
    const [r] = await reg.db.batch([reg.db.prepare('DELETE FROM skills WHERE name = ?').bind(name), reg.db.prepare('DELETE FROM skill_files WHERE skill = ?').bind(name)])
    if (r.meta.changes !== 1) throw new HttpError(404, 'not_found')
    return json({ ok: true })
  } },
]
