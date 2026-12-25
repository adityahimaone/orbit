// The skill library. The owner writes or imports a skill; agents only read it.
import { MAX_ABOUT, MAX_SKILL, parseSkill, SECRET, SKILL_NAME } from '../../web/src/skill.ts'
import { authAgent } from './agent.ts'
import { record } from './audit.ts'
import type { Read, Registry, Write } from './registry.ts'
import { keepVersion, sweep } from './skill-versions.ts'
import { body, HttpError, json, sha256 } from './util.ts'

type Row = { name: string; description: string; body: string; enabled: number; source: string; updated_at: number }
export const MAX_SKILLS = 200
const NAME = '([a-z0-9][a-z0-9-]{0,63})'

export const listSkills = async (reg: Registry, all = false) =>
  (await reg.db.prepare(`SELECT name, description, enabled, source, updated_at, LENGTH(body) AS size, (SELECT COUNT(*) FROM skill_files WHERE skill = name) AS files FROM skills ${all ? '' : 'WHERE enabled = 1'} ORDER BY name`).all<Omit<Row, 'body'> & { size: number; files: number }>()).results
    .map((s) => ({ ...s, enabled: !!s.enabled }))

const filesOf = async (reg: Registry, name: string) => (await reg.db.prepare('SELECT path, LENGTH(text) AS size FROM skill_files WHERE skill = ? ORDER BY path').bind(name).all<{ path: string; size: number }>()).results

/** The names in one folder of a skill. A large skill shows its folders only with the number of files. */
function folder(paths: string[], at = '') {
  if (paths.length <= 60) return paths.join(', ')
  const names = new Map<string, number>()
  for (const p of paths) {
    const [first, ...rest] = p.slice(at.length).split('/')
    names.set(rest.length ? `${at}${first}/` : p, (names.get(`${at}${first}/`) ?? 0) + 1)
  }
  return [...names].map(([p, n]) => (p.endsWith('/') ? `${p} (${n} files, give this path to list them)` : p)).join(', ')
}

/** For agents. The instructions name the other files, so an agent has to know that it can read them. */
export async function readSkill(reg: Registry, name: unknown) {
  const s = await reg.db.prepare('SELECT * FROM skills WHERE name = ? AND enabled = 1').bind(String(name)).first<Row>()
  const files = s ? await filesOf(reg, s.name) : []
  return s && { ...s, body: files.length ? `${s.body}\n\n---\nThis skill has more files. Read one with the Orbit tool read_skill_file (name "${s.name}"): ${folder(files.map((f) => f.path))}` : s.body }
}

const PART = 100_000
/** One file, in parts when it is long, or the names in a folder when the path ends with a slash. */
export async function readSkillFile(reg: Registry, name: unknown, path: unknown, from: unknown) {
  const p = String(path), start = Number.isSafeInteger(from) && (from as number) > 0 ? (from as number) : 0
  if (p.endsWith('/')) {
    const { results } = await reg.db.prepare('SELECT f.path FROM skill_files f JOIN skills s ON s.name = f.skill WHERE s.enabled = 1 AND f.skill = ?1 AND SUBSTR(f.path, 1, LENGTH(?2)) = ?2 ORDER BY f.path').bind(String(name), p).all<{ path: string }>()
    return results.length ? folder(results.map((f) => f.path), p) : null
  }
  const f = await reg.db.prepare('SELECT SUBSTR(f.text, ?3 + 1, ?4) AS text, LENGTH(f.text) AS size FROM skill_files f JOIN skills s ON s.name = f.skill WHERE s.enabled = 1 AND f.skill = ?1 AND f.path = ?2').bind(String(name), p, start, PART).first<{ text: string; size: number }>()
  return f && (f.size > start + PART ? `${f.text}\n\n--- Cut here. The file has ${f.size} characters, read on with from: ${start + PART}` : f.text)
}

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

const PAGE = 2_000_000
/** The texts of one skill, some at a time. `next` says where to go on. */
export async function sendSkillFiles(reg: Registry, req: Request, name: string, after: string) {
  await authAgent(reg, req, 'skills')
  if (!(await reg.enabled('tools'))) throw new HttpError(403, 'module_off')
  const left = (await reg.db.prepare('SELECT f.path, LENGTH(f.text) AS size FROM skill_files f JOIN skills s ON s.name = f.skill WHERE s.enabled = 1 AND f.skill = ? AND f.path > ? ORDER BY f.path').bind(name, after).all<{ path: string; size: number }>()).results
  let size = 0
  const cut = left.findIndex((f, i) => (size += f.size) > PAGE && i > 0), page = cut < 0 ? left : left.slice(0, cut)
  const files = page.length ? (await reg.db.prepare('SELECT path, text FROM skill_files WHERE skill = ? AND path > ? AND path <= ? ORDER BY path').bind(name, after, page.at(-1)!.path).all()).results : []
  return json({ files, ...(cut < 0 ? {} : { next: page.at(-1)!.path }) })
}

export const skillReads: Read[] = [
  { path: /^skills$/, run: async (reg) => ({ skills: await listSkills(reg, true), max: MAX_SKILLS }) },
  { path: new RegExp(`^skills/${NAME}$`), run: async (reg, [name]) => {
    const s = await reg.db.prepare('SELECT * FROM skills WHERE name = ?').bind(name).first<Row>()
    if (!s) throw new HttpError(404, 'not_found')
    const versions = (await reg.db.prepare('SELECT id, at, source, (SELECT COUNT(*) FROM skill_version_files WHERE version = id) AS files FROM skill_versions WHERE name = ? ORDER BY id DESC').bind(name).all()).results
    return { ...s, enabled: !!s.enabled, files: await filesOf(reg, name), versions }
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
    const old = await reg.db.prepare('SELECT source, body, description FROM skills WHERE name = ?').bind(name).first<{ source: string; body: string; description: string }>()
    // An imported skill names a repository instead of a file, and an edit keeps that.
    const source = !b.source ? '' : b.source === old?.source ? old.source : rawGithub(b.source)
    if (!SKILL_NAME.test(name) || !text || !about || about.length > MAX_ABOUT || typeof b.enabled !== 'boolean' || source === null) throw new HttpError(400, 'invalid_input')
    if (text.length > MAX_SKILL) throw new HttpError(400, 'skill_too_long')
    if (SECRET.test(text) || SECRET.test(about)) throw new HttpError(400, 'looks_like_secret')
    const n = await reg.db.prepare('SELECT COUNT(*) AS n, SUM(name = ?) AS mine FROM skills').bind(name).first<{ n: number; mine: number | null }>()
    // A new skill must not replace a skill that is already there.
    if (n!.mine && b.create === true) throw new HttpError(409, 'name_taken')
    if (!n!.mine && n!.n >= MAX_SKILLS) throw new HttpError(409, 'too_many_skills')
    await record(reg.db, reg.now(), 'owner', 'tools.skill_saved', `${name} ${sha256(text).slice(0, 12)}${b.enabled ? '' : ', off'}`)
    const save = reg.db.prepare(`INSERT INTO skills (name, description, body, enabled, source, updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT(name) DO UPDATE SET description = excluded.description, body = excluded.body, enabled = excluded.enabled, source = excluded.source, updated_at = excluded.updated_at`)
      .bind(name, about, text, b.enabled ? 1 : 0, source, reg.now())
    // Switching a skill on or off makes no version.
    await reg.db.batch(old && (old.body !== text || old.description !== about) ? [...keepVersion(reg, name), save, ...sweep(reg)] : [save])
    return json({ ok: true })
  } },
  { method: 'DELETE', path: new RegExp(`^skills/${NAME}$`), own: true, run: async (reg, [name]) => {
    await record(reg.db, reg.now(), 'owner', 'tools.skill_removed', name)
    const [r] = await reg.db.batch([reg.db.prepare('DELETE FROM skills WHERE name = ?').bind(name), reg.db.prepare('DELETE FROM skill_files WHERE skill = ?').bind(name), reg.db.prepare('DELETE FROM skill_versions WHERE name = ?').bind(name), ...sweep(reg)])
    if (r.meta.changes !== 1) throw new HttpError(404, 'not_found')
    return json({ ok: true })
  } },
]
