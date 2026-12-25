// Whole skill folders that a computer sends. They wait here until the owner has read them:
// a skill is text that every agent follows, and most of them are written by strangers.
import { canRun, filePath, MAX_ABOUT, MAX_FILE, MAX_FILES, MAX_FOLDER, MAX_SKILL, parseSkill, RUNS, SECRET, SKILL_NAME, type SkillFile } from '../../web/src/skill.ts'
import { authAgent, touch } from './agent.ts'
import { record } from './audit.ts'
import type { Read, Registry, Write } from './registry.ts'
import { type Content, current, type FileInfo, keepVersion, sweep } from './skill-versions.ts'
import { MAX_SKILLS } from './skills.ts'
import { body, HttpError, json, sha256 } from './util.ts'

type Sent = { path: string; hash: string }
/** `files` is only there in imports from before the texts had a table of their own. */
type Data = { description: string; body: string; source: string; left_out: string[]; mark?: string; files?: SkillFile[] }
type Row = { name: string; data: string; hash: string; sender: string; at: number }
const MAX_WAITING = 150
const NAME = '([a-z0-9][a-z0-9-]{0,63})'
const HASH = /^[0-9a-f]{64}$/
const strings = (v: unknown, max: number): v is string[] => Array.isArray(v) && v.length <= max && v.every((x) => typeof x === 'string' && x.length <= 300)

function checkText(text: unknown): asserts text is string {
  if (typeof text !== 'string' || text.includes('\0')) throw new HttpError(400, 'invalid_input')
  if (Buffer.byteLength(text) > MAX_FILE) throw new HttpError(400, 'skill_too_long')
  if (SECRET.test(text)) throw new HttpError(400, 'looks_like_secret')
}

function parse(b: Record<string, unknown>) {
  const bad = new HttpError(400, 'invalid_input')
  if (typeof b.name !== 'string' || !SKILL_NAME.test(b.name) || typeof b.text !== 'string' || !strings(b.left_out, 200)) throw bad
  // Only the name and the description survive from the header. Other fields can give an agent rights.
  const { description, body: text } = parseSkill(b.text)
  if (!description || !text) throw bad
  if (description.length > MAX_ABOUT) throw new HttpError(400, 'description_too_long')
  if (text.length > MAX_SKILL) throw new HttpError(400, 'skill_too_long')
  if (SECRET.test(description) || SECRET.test(text)) throw new HttpError(400, 'looks_like_secret')
  const source = b.source === '' ? '' : typeof b.source === 'string' && /^[\w-]+\/(?!\.+$)[\w.-]+$/.test(b.source) ? `https://github.com/${b.source}` : null
  if (source === null || !Array.isArray(b.files) || b.files.length > MAX_FILES) throw bad
  // An orbit-link from before the checksums sends the texts at once.
  const texts: string[] = []
  const files = b.files.map((f): Sent => {
    if (typeof f?.path !== 'string' || !filePath(f.path)) throw bad
    if (typeof f.text !== 'string' && HASH.test(f.hash)) return { path: f.path, hash: f.hash }
    checkText(f.text)
    texts.push(f.text)
    return { path: f.path, hash: sha256(f.text) }
  }).sort((x, y) => (x.path < y.path ? -1 : 1))
  // On a Mac and on Windows "A" and "a" are one file, and nothing can be a file and a folder.
  const paths = new Set(files.map((f) => f.path.toLowerCase()))
  if (paths.size !== files.length || [...paths].some((p) => p.split('/').some((_, i, all) => i > 0 && paths.has(all.slice(0, i).join('/'))))) throw bad
  // The computer makes the same checksum, see Parcel.Mark in internal/link/skillsend.go.
  const mark = sha256([{ path: 'SKILL.md', hash: sha256(b.text) }, ...files].sort((x, y) => (x.path < y.path ? -1 : 1)).map((f) => `${f.hash}  ${f.path}\n`).join(''))
  return { name: b.name, data: { description, body: text, source, left_out: b.left_out, mark } satisfies Data, files, texts }
}

const digest = (d: { description: string; body: string }, files: Sent[]) => sha256(JSON.stringify([d.description, d.body, files.map((f) => [f.path, f.hash])]))

/** D1 takes at most 2 MB in one value, so small texts share a statement and a large one goes alone. */
function putTexts(reg: Registry, texts: string[]) {
  const all = texts.map((t) => ({ h: sha256(t), t }))
  const groups: (typeof all)[] = []
  let size = Infinity
  for (const x of all.filter((x) => x.t.length < 100_000)) {
    if ((size += x.t.length + 100) > 300_000) { groups.push([]); size = x.t.length }
    groups.at(-1)!.push(x)
  }
  const keep = 'ON CONFLICT(hash) DO UPDATE SET at = excluded.at'
  return [
    ...groups.map((g) => reg.db.prepare(`INSERT INTO skill_texts SELECT value ->> 'h', value ->> 't', ?1 FROM json_each(?2) WHERE true ${keep}`).bind(reg.now(), JSON.stringify(g))),
    ...all.filter((x) => x.t.length >= 100_000).map((x) => reg.db.prepare(`INSERT INTO skill_texts VALUES (?,?,?) ${keep}`).bind(x.h, x.t, reg.now())),
  ]
}
const putSent = (reg: Registry, name: string, version: string, files: Sent[]) =>
  reg.db.prepare("INSERT OR IGNORE INTO skill_sent SELECT ?1, ?2, value ->> 'path', value ->> 'hash' FROM json_each(?3)").bind(name, version, JSON.stringify(files))

const sender = async (reg: Registry, req: Request) => {
  const id = await authAgent(reg, req, 'skills-send')
  if (!(await reg.enabled('tools'))) throw new HttpError(403, 'module_off')
  return id
}

/** Texts that `receiveSkill` asked for. Alone they are not part of any skill, and unused ones go away after a day. */
export async function receiveTexts(reg: Registry, req: Request) {
  await sender(reg, req)
  const { texts } = await body(req, MAX_FILE * 4)
  if (!Array.isArray(texts) || !texts.length || texts.length > MAX_FILES) throw new HttpError(400, 'invalid_input')
  texts.forEach(checkText)
  await reg.db.batch(putTexts(reg, texts))
  return json({ ok: true })
}

/** One skill from a computer. Nothing an agent can read changes here. */
export async function receiveSkill(reg: Registry, req: Request) {
  const id = await sender(reg, req)
  const { name, data, files, texts } = parse(await body(req, 4_000_000))
  const hash = digest(data, files), old = await current(reg, name)
  await touch(reg, id)
  if (old && digest(old, old.files) === hash) {
    await reg.db.batch([
      reg.db.prepare('UPDATE skills SET mark = ? WHERE name = ?').bind(data.mark, name),
      reg.db.prepare('DELETE FROM skill_imports WHERE name = ?').bind(name),
    ])
    return json({ state: 'same' })
  }
  if (texts.length) await reg.db.batch(putTexts(reg, texts))
  const list = JSON.stringify([...new Set(files.map((f) => f.hash))])
  const [, , have] = await reg.db.batch<any>([
    reg.db.prepare('INSERT OR IGNORE INTO skill_texts SELECT hash, MIN(text), ?1 FROM skill_files WHERE hash IN (SELECT value FROM json_each(?2)) GROUP BY hash').bind(reg.now(), list),
    reg.db.prepare('UPDATE skill_texts SET at = ?1 WHERE hash IN (SELECT value FROM json_each(?2))').bind(reg.now(), list),
    reg.db.prepare('SELECT hash, LENGTH(CAST(text AS BLOB)) AS size FROM skill_texts WHERE hash IN (SELECT value FROM json_each(?))').bind(list),
  ])
  const size = new Map((have.results as { hash: string; size: number }[]).map((r) => [r.hash, r.size]))
  const need = [...new Set(files.map((f) => f.hash).filter((h) => !size.has(h)))]
  if (need.length) return json({ state: 'send', need })
  if (files.reduce((n, f) => n + size.get(f.hash)!, 0) > MAX_FOLDER) throw new HttpError(400, 'skill_too_long')
  const n = await reg.db.prepare('SELECT COUNT(*) AS n FROM skill_imports WHERE name <> ?').bind(name).first<{ n: number }>()
  if (n!.n >= MAX_WAITING) throw new HttpError(409, 'too_many_waiting')
  const from = await reg.db.prepare('SELECT label FROM agent_tokens WHERE id = ?').bind(id).first<{ label: string }>()
  await reg.db.batch([
    putSent(reg, name, hash, files),
    reg.db.prepare('INSERT OR REPLACE INTO skill_imports VALUES (?,?,?,?,?)').bind(name, JSON.stringify(data), hash, from!.label, reg.now()),
  ])
  await reg.changed()
  return json({ state: 'waiting' })
}

/** What `orbit-link skills update` compares with: which version of each skill the library, the queue and the owner know. */
export async function sendMarks(reg: Registry, req: Request) {
  await sender(reg, req)
  return json({ skills: (await reg.db.prepare("SELECT s.name, s.mark, s.refused, COALESCE(json_extract(i.data, '$.mark'), '') AS waiting FROM skills s LEFT JOIN skill_imports i ON i.name = s.name ORDER BY s.name").all()).results })
}

async function waiting(reg: Registry, name: string) {
  const r = await reg.db.prepare('SELECT * FROM skill_imports WHERE name = ?').bind(name).first<Row>()
  if (!r) throw new HttpError(404, 'not_found')
  const { files, ...data } = JSON.parse(r.data) as Data
  if (files) await reg.db.batch([
    ...putTexts(reg, files.map((f) => f.text)),
    putSent(reg, name, r.hash, files.map((f) => ({ path: f.path, hash: sha256(f.text) }))),
    reg.db.prepare('UPDATE skill_imports SET data = ? WHERE name = ? AND hash = ?').bind(JSON.stringify(data), name, r.hash),
  ])
  return { ...r, data }
}

export const importReads: Read[] = [
  { path: /^skill-imports$/, run: async (reg) => {
    const [list, files] = await reg.db.batch<any>([
      reg.db.prepare(`SELECT i.name, i.sender, i.at, i.hash, json_extract(i.data, '$.description') AS description, json_extract(i.data, '$.source') AS source, json_extract(i.data, '$.body') AS body,
        s.name IS NOT NULL AS known FROM skill_imports i LEFT JOIN skills s ON s.name = i.name ORDER BY i.name`),
      // "same" is a file that the library has already, so it asks for no new look.
      reg.db.prepare(`SELECT s.name, s.path, EXISTS (SELECT 1 FROM skill_files f WHERE f.skill = s.name AND f.path = s.path AND f.hash = s.hash) AS same FROM skill_sent s JOIN skill_imports i ON i.name = s.name AND i.hash = s.version
        UNION ALL SELECT i.name, f.value ->> 'path', 0 FROM skill_imports i, json_each(i.data, '$.files') f`),
    ])
    const of = Map.groupBy(files.results as { name: string; path: string; same: number }[], (f) => f.name)
    return { imports: (list.results as (Omit<Row, 'data'> & { description: string; source: string; body: string; known: number })[]).map(({ body: text, ...r }) => {
      const all = of.get(r.name) ?? []
      return { ...r, known: !!r.known, files: all.length, scripts: all.filter((f) => !f.same && canRun(f.path)).length, runs: RUNS.test(`${r.description}\n${text}`) }
    }) }
  } },
  { path: new RegExp(`^skill-imports/${NAME}$`), run: async (reg, [name]) => {
    const { data: { mark: _, ...d }, hash, sender, at } = await waiting(reg, name)
    const files = (await reg.db.prepare('SELECT s.path, s.hash, LENGTH(t.text) AS size FROM skill_sent s JOIN skill_texts t ON t.hash = s.hash WHERE s.name = ? AND s.version = ? ORDER BY s.path').bind(name, hash).all<FileInfo>()).results
    return { ...(d satisfies Omit<Content, 'files'>), name, files, hash, sender, at, current: await current(reg, name) }
  } },
]

export const importWrites: Write[] = [
  // The hash says which version was on screen, because the computer may have sent another one since.
  { method: 'POST', path: new RegExp(`^skill-imports/${NAME}/approve$`), own: true, run: async (reg, [name], req) => {
    const b = await body(req)
    const r = await waiting(reg, name)
    if (r.hash !== b.hash) throw new HttpError(409, 'skill_changed')
    const n = await reg.db.prepare('SELECT COUNT(*) AS n FROM skills WHERE name <> ?').bind(name).first<{ n: number }>()
    if (n!.n >= MAX_SKILLS) throw new HttpError(409, 'too_many_skills')
    const d = r.data
    await record(reg.db, reg.now(), 'owner', 'tools.skill_imported', `${name} ${r.hash.slice(0, 12)} from ${r.sender}${d.source ? `, ${d.source}` : ''}`)
    await reg.db.batch([
      ...keepVersion(reg, name),
      reg.db.prepare(`INSERT INTO skills (name, description, body, enabled, source, updated_at, mark) VALUES (?,?,?,1,?,?,?)
        ON CONFLICT(name) DO UPDATE SET description = excluded.description, body = excluded.body, source = excluded.source, updated_at = excluded.updated_at, mark = excluded.mark, refused = ''`).bind(name, d.description, d.body, d.source, reg.now(), d.mark ?? ''),
      reg.db.prepare('DELETE FROM skill_files WHERE skill = ?').bind(name),
      reg.db.prepare('INSERT INTO skill_files (skill, path, text, hash) SELECT s.name, s.path, t.text, s.hash FROM skill_sent s JOIN skill_texts t ON t.hash = s.hash WHERE s.name = ? AND s.version = ?').bind(name, r.hash),
      reg.db.prepare('DELETE FROM skill_imports WHERE name = ? AND hash = ?').bind(name, r.hash),
      ...sweep(reg),
    ])
    return json({ ok: true })
  } },
  { method: 'DELETE', path: new RegExp(`^skill-imports/${NAME}$`), own: true, run: async (reg, [name]) => {
    await record(reg.db, reg.now(), 'owner', 'tools.skill_refused', name)
    const [, r] = await reg.db.batch([
      // `orbit-link skills update` does not offer this version again.
      reg.db.prepare("UPDATE skills SET refused = COALESCE((SELECT json_extract(data, '$.mark') FROM skill_imports WHERE name = ?1), '') WHERE name = ?1").bind(name),
      reg.db.prepare('DELETE FROM skill_imports WHERE name = ?').bind(name),
      ...sweep(reg),
    ])
    if (r.meta.changes !== 1) throw new HttpError(404, 'not_found')
    return json({ ok: true })
  } },
]
