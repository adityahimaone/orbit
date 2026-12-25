// What the library held before an approval or an edit, so that the owner can go back.
import { record } from './audit.ts'
import type { Read, Registry, Write } from './registry.ts'
import { HttpError, json } from './util.ts'

export type FileInfo = { path: string; hash: string; size: number }
export type Content = { description: string; body: string; source: string; files: FileInfo[] }
type Version = { id: number; name: string; at: number; description: string; body: string; source: string; mark: string }
const KEEP = 5
const DAY = 86_400

/** Statements that keep the skill as it is now. They do nothing for a skill that is not there. */
export const keepVersion = (reg: Registry, name: string) => [
  reg.db.prepare('INSERT INTO skill_versions (name, at, description, body, source, mark) SELECT name, ?, description, body, source, mark FROM skills WHERE name = ?').bind(reg.now(), name),
  reg.db.prepare('INSERT OR IGNORE INTO skill_texts SELECT hash, MIN(text), ? FROM skill_files WHERE skill = ? GROUP BY hash').bind(reg.now(), name),
  reg.db.prepare('INSERT INTO skill_version_files SELECT (SELECT MAX(id) FROM skill_versions WHERE name = ?1), path, hash FROM skill_files WHERE skill = ?1').bind(name),
]

/** Statements that remove old versions, answered imports and texts that nothing uses. A text that just came in stays for a day. */
export const sweep = (reg: Registry) => [
  reg.db.prepare('DELETE FROM skill_versions WHERE id IN (SELECT id FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY name ORDER BY id DESC) AS n FROM skill_versions) WHERE n > ?)').bind(KEEP),
  reg.db.prepare('DELETE FROM skill_version_files WHERE version NOT IN (SELECT id FROM skill_versions)'),
  reg.db.prepare('DELETE FROM skill_sent WHERE NOT EXISTS (SELECT 1 FROM skill_imports i WHERE i.name = skill_sent.name AND i.hash = skill_sent.version)'),
  reg.db.prepare('DELETE FROM skill_texts WHERE at < ? AND hash NOT IN (SELECT hash FROM skill_sent) AND hash NOT IN (SELECT hash FROM skill_version_files)').bind(reg.now() - DAY),
]

/** What the library holds under this name. */
export async function current(reg: Registry, name: string): Promise<Content | null> {
  const [s, f] = await reg.db.batch<any>([
    reg.db.prepare('SELECT description, body, source FROM skills WHERE name = ?').bind(name),
    reg.db.prepare('SELECT path, hash, LENGTH(text) AS size FROM skill_files WHERE skill = ? ORDER BY path').bind(name),
  ])
  return s.results.length ? { ...s.results[0], files: f.results } : null
}

export const versionReads: Read[] = [
  // One file of a skill, an import or an old version. The page asks for them one by one, because a skill can be large.
  { path: /^skill-texts\/([0-9a-f]{64})$/, run: async (reg, [hash]) => {
    const r = await reg.db.prepare('SELECT text FROM skill_texts WHERE hash = ?1 UNION ALL SELECT text FROM skill_files WHERE hash = ?1 LIMIT 1').bind(hash).first<{ text: string }>()
    if (!r) throw new HttpError(404, 'not_found')
    return r
  } },
  { path: /^skill-versions\/(\d{1,12})$/, run: async (reg, [id]) => {
    const [v, f] = await reg.db.batch<any>([
      reg.db.prepare('SELECT * FROM skill_versions WHERE id = ?').bind(Number(id)),
      reg.db.prepare('SELECT f.path, f.hash, LENGTH(t.text) AS size FROM skill_version_files f JOIN skill_texts t ON t.hash = f.hash WHERE f.version = ? ORDER BY f.path').bind(Number(id)),
    ])
    const { mark: _, ...version } = (v.results[0] ?? {}) as Version
    if (!v.results.length) throw new HttpError(404, 'not_found')
    return { ...version, files: f.results, left_out: [], current: await current(reg, version.name) }
  } },
]

export const versionWrites: Write[] = [
  { method: 'POST', path: /^skill-versions\/(\d{1,12})\/restore$/, own: true, run: async (reg, [key]) => {
    const id = Number(key), v = await reg.db.prepare('SELECT * FROM skill_versions WHERE id = ?').bind(id).first<Version>()
    if (!v) throw new HttpError(404, 'not_found')
    await record(reg.db, reg.now(), 'owner', 'tools.skill_restored', `${v.name}, version of ${new Date(v.at * 1000).toISOString().slice(0, 16)}Z`)
    await reg.db.batch([
      ...keepVersion(reg, v.name),
      // The computer still has the version that is replaced here, and must not offer it again.
      reg.db.prepare('UPDATE skills SET description = ?1, body = ?2, source = ?3, refused = CASE mark WHEN ?4 THEN refused ELSE mark END, mark = ?4, updated_at = ?5 WHERE name = ?6').bind(v.description, v.body, v.source, v.mark, reg.now(), v.name),
      reg.db.prepare('DELETE FROM skill_files WHERE skill = ?').bind(v.name),
      reg.db.prepare('INSERT INTO skill_files (skill, path, text, hash) SELECT ?, f.path, t.text, f.hash FROM skill_version_files f JOIN skill_texts t ON t.hash = f.hash WHERE f.version = ?').bind(v.name, id),
      ...sweep(reg),
    ])
    return json({ ok: true })
  } },
]
