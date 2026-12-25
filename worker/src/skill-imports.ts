// Whole skill folders that a computer sends. They wait here until the owner has read them:
// a skill is text that every agent follows, and most of them are written by strangers.
import { filePath, MAX_FILE, MAX_FILES, MAX_FOLDER, MAX_SKILL, parseSkill, SECRET, SKILL_NAME, type SkillFile } from '../../web/src/skill.ts'
import { authAgent, touch } from './agent.ts'
import { record } from './audit.ts'
import type { Read, Registry, Write } from './registry.ts'
import { MAX_SKILLS } from './skills.ts'
import { body, HttpError, json, sha256 } from './util.ts'

type Data = { description: string; body: string; source: string; files: SkillFile[]; left_out: string[] }
type Row = { name: string; data: string; hash: string; sender: string; at: number }
const MAX_WAITING = 150
const NAME = '([a-z0-9][a-z0-9-]{0,63})'
const strings = (v: unknown, max: number): v is string[] => Array.isArray(v) && v.length <= max && v.every((x) => typeof x === 'string' && x.length <= 300)

function parse(b: Record<string, unknown>): Data & { name: string } {
  const bad = new HttpError(400, 'invalid_input')
  if (typeof b.name !== 'string' || !SKILL_NAME.test(b.name) || typeof b.text !== 'string' || !strings(b.left_out, 200)) throw bad
  // Only the name and the description survive from the header. Other fields can give an agent rights.
  const { description, body: text } = parseSkill(b.text)
  if (!description || description.length > 1024 || !text) throw bad
  if (text.length > MAX_SKILL) throw new HttpError(400, 'skill_too_long')
  const source = b.source === '' ? '' : typeof b.source === 'string' && /^[\w-]+\/(?!\.+$)[\w.-]+$/.test(b.source) ? `https://github.com/${b.source}` : null
  if (source === null || !Array.isArray(b.files) || b.files.length > MAX_FILES) throw bad
  const files = b.files.map((f): SkillFile => {
    if (typeof f?.path !== 'string' || !filePath(f.path) || typeof f.text !== 'string' || f.text.length > MAX_FILE || f.text.includes('\0')) throw bad
    return { path: f.path, text: f.text }
  }).sort((x, y) => (x.path < y.path ? -1 : 1))
  // On a Mac and on Windows "A" and "a" are one file, and nothing can be a file and a folder.
  const paths = files.map((f) => f.path.toLowerCase())
  if (new Set(paths).size !== paths.length || paths.some((p) => paths.some((q) => q.startsWith(`${p}/`)))) throw bad
  if (files.reduce((n, f) => n + f.text.length, text.length) > MAX_FOLDER) throw new HttpError(400, 'skill_too_long')
  if ([description, text, ...files.map((f) => f.text)].some((x) => SECRET.test(x))) throw new HttpError(400, 'looks_like_secret')
  return { name: b.name, description, body: text, source, files, left_out: b.left_out }
}

const digest = (d: Pick<Data, 'description' | 'body' | 'files'>) => sha256(JSON.stringify([d.description, d.body, d.files.map((f) => [f.path, f.text])]))

/** What the library holds under this name, in the shape of an import. */
async function current(reg: Registry, name: string) {
  const [s, f] = await reg.db.batch<any>([
    reg.db.prepare('SELECT description, body FROM skills WHERE name = ?').bind(name),
    reg.db.prepare('SELECT path, text FROM skill_files WHERE skill = ? ORDER BY path').bind(name),
  ])
  return s.results.length ? { ...(s.results[0] as { description: string; body: string }), files: f.results as SkillFile[] } : null
}

/** One skill from a computer. Nothing an agent can read changes here. */
export async function receiveSkill(reg: Registry, req: Request) {
  const id = await authAgent(reg, req, 'skills-send')
  if (!(await reg.enabled('tools'))) throw new HttpError(403, 'module_off')
  const { name, ...d } = parse(await body(req, MAX_FOLDER * 4))
  const hash = digest(d), old = await current(reg, name)
  await touch(reg, id)
  if (old && digest(old) === hash) return json({ state: 'same' })
  const n = await reg.db.prepare('SELECT COUNT(*) AS n FROM skill_imports WHERE name <> ?').bind(name).first<{ n: number }>()
  if (n!.n >= MAX_WAITING) throw new HttpError(409, 'too_many_waiting')
  const from = await reg.db.prepare('SELECT label FROM agent_tokens WHERE id = ?').bind(id).first<{ label: string }>()
  await reg.db.prepare('INSERT OR REPLACE INTO skill_imports VALUES (?,?,?,?,?)').bind(name, JSON.stringify(d), hash, from!.label, reg.now()).run()
  await reg.changed()
  return json({ state: 'waiting' })
}

export const importReads: Read[] = [
  { path: /^skill-imports$/, run: async (reg) => ({
    imports: (await reg.db.prepare(`SELECT i.name, i.sender, i.at, json_extract(i.data, '$.description') AS description, json_extract(i.data, '$.source') AS source, json_array_length(i.data, '$.files') AS files,
      s.name IS NOT NULL AS known FROM skill_imports i LEFT JOIN skills s ON s.name = i.name ORDER BY i.name`).all<{ known: number }>()).results.map((r) => ({ ...r, known: !!r.known })),
  }) },
  { path: new RegExp(`^skill-imports/${NAME}$`), run: async (reg, [name]) => {
    const r = await reg.db.prepare('SELECT * FROM skill_imports WHERE name = ?').bind(name).first<Row>()
    if (!r) throw new HttpError(404, 'not_found')
    return { ...(JSON.parse(r.data) as Data), name, hash: r.hash, sender: r.sender, at: r.at, current: await current(reg, name) }
  } },
]

export const importWrites: Write[] = [
  // The hash says which version was on screen, because the computer may have sent another one since.
  { method: 'POST', path: new RegExp(`^skill-imports/${NAME}/approve$`), own: true, run: async (reg, [name], req) => {
    const b = await body(req)
    const r = await reg.db.prepare('SELECT * FROM skill_imports WHERE name = ?').bind(name).first<Row>()
    if (!r) throw new HttpError(404, 'not_found')
    if (r.hash !== b.hash) throw new HttpError(409, 'skill_changed')
    const n = await reg.db.prepare('SELECT COUNT(*) AS n FROM skills WHERE name <> ?').bind(name).first<{ n: number }>()
    if (n!.n >= MAX_SKILLS) throw new HttpError(409, 'too_many_skills')
    const d = JSON.parse(r.data) as Data
    await record(reg.db, reg.now(), 'owner', 'tools.skill_imported', `${name} ${r.hash.slice(0, 12)} from ${r.sender}${d.source ? `, ${d.source}` : ''}`)
    await reg.db.batch([
      reg.db.prepare(`INSERT INTO skills (name, description, body, enabled, source, updated_at) VALUES (?,?,?,1,?,?)
        ON CONFLICT(name) DO UPDATE SET description = excluded.description, body = excluded.body, source = excluded.source, updated_at = excluded.updated_at`).bind(name, d.description, d.body, d.source, reg.now()),
      reg.db.prepare('DELETE FROM skill_files WHERE skill = ?').bind(name),
      // One statement for all files, because the free plan counts statements.
      reg.db.prepare("INSERT INTO skill_files (skill, path, text, hash) SELECT ?1, value ->> 'path', value ->> 'text', value ->> 'hash' FROM json_each(?2)").bind(name, JSON.stringify(d.files.map((f) => ({ ...f, hash: sha256(f.text) })))),
      reg.db.prepare('DELETE FROM skill_imports WHERE name = ? AND hash = ?').bind(name, r.hash),
    ])
    return json({ ok: true })
  } },
  { method: 'DELETE', path: new RegExp(`^skill-imports/${NAME}$`), own: true, run: async (reg, [name]) => {
    await record(reg.db, reg.now(), 'owner', 'tools.skill_refused', name)
    const r = await reg.db.prepare('DELETE FROM skill_imports WHERE name = ?').bind(name).run()
    if (r.meta.changes !== 1) throw new HttpError(404, 'not_found')
    return json({ ok: true })
  } },
]
