// The shape of the context files in the Obsidian vault, shared by the worker and the page.
// A memory is one list line that the owner can read and edit:
//   - Prefers short answers. <!-- 2026-12-25 · claude-code -->  ^m-1a2b3c4d
// Lines under "## Archive" are old and are never given to agents.

export const kinds = ['profile', 'preference', 'decision', 'fact', 'project'] as const
export type Kind = (typeof kinds)[number]

/** Every file Orbit reads. PERSONA.md is the owner's alone, so no kind writes to it. */
export const FILES = ['USER.md', 'PERSONA.md', 'memory/preferences.md', 'memory/decisions.md', 'memory/facts.md', 'memory/projects.md'] as const
export type File = (typeof FILES)[number]
export const fileOf: Record<Kind, File> = { profile: 'USER.md', preference: 'memory/preferences.md', decision: 'memory/decisions.md', fact: 'memory/facts.md', project: 'memory/projects.md' }

export const DEFAULT_FOLDER = '40-Agents/Context'
export const MAX_TEXT = 500

export type Entry = { id: string; kind: Kind; text: string; meta: string; project: string; pinned: boolean }

const ITEM = /^[-*]\s+(.*)$/
const BLOCK = /\s*\^([A-Za-z0-9-]+)\s*$/
const NOTE = /\s*<!--\s*(.*?)\s*-->/g
const HEADING = /^(#{1,6})\s+(.*?)\s*$/
const ARCHIVE = /^archived?$/i

/** Obsidian frontmatter is for the vault, not for agents. */
export const withoutFrontmatter = (text: string) => text.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/, '')

/** A short stable name for a line that has no block id of its own. */
function hash(text: string) {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  return (h >>> 0).toString(16).padStart(8, '0')
}

/** Each line with the second-level heading it is under, and whether that part is the archive. */
function walk(lines: string[]) {
  let section = '', archived = 0
  return lines.map((line) => {
    const h = HEADING.exec(line)
    if (h) {
      const level = h[1].length
      if (ARCHIVE.test(h[2])) archived = level
      else if (archived && level <= archived) archived = 0
      if (level === 2) section = h[2]
      else if (level === 1) section = ''
    }
    return { line, section, archived: archived > 0, heading: !!h }
  })
}

function entry(line: string, kind: Kind, section: string): Entry | null {
  const item = ITEM.exec(line)
  if (!item) return null
  const block = BLOCK.exec(item[1])?.[1]
  const rest = item[1].replace(BLOCK, '')
  const meta = [...rest.matchAll(NOTE)].map((m) => m[1]).join(' · ')
  const text = rest.replace(NOTE, '').trim()
  return text ? { id: block ?? `h-${hash(`${section}\n${text}`)}`, kind, text, meta, project: kind === 'project' ? section : '', pinned: /(^|\s)#pin\b/.test(text) } : null
}

export function entries(body: string, kind: Kind): Entry[] {
  return walk(withoutFrontmatter(body).split(/\r?\n/)).flatMap((l) => (l.archived ? [] : entry(l.line, kind, l.section) ?? []))
}

/** The file without its archive. */
export const active = (body: string) => walk(withoutFrontmatter(body).split(/\r?\n/)).filter((l) => !l.archived).map((l) => l.line).join('\n').trim()

export type Change = { kind: Kind; text: string; project: string; replaces: string; id: string; date: string; agent: string; op?: 'archive' | 'keep' }

/** Where the notes are edited. */
export const LIVING_BRAIN = 'https://notes.adityahimaone.space'

/** Days since the date a line was written or last confirmed, or null when it has none. */
export function lineAge(meta: string, today: string): number | null {
  const date = /\b(\d{4}-\d{2}-\d{2})\b/.exec(meta)?.[1]
  return date ? Math.round((Date.parse(today) - Date.parse(date)) / 86_400_000) : null
}
export const STILL_TRUE_AFTER = 90

const words = (text: string) => new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2))

/** For each line that shares most of its words with another one, the text of that other line. */
export function nearDuplicates(all: { id: string; kind: Kind; text: string }[]): Map<string, string> {
  const sets = all.map((e) => words(e.text))
  const out = new Map<string, string>()
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
    const a = sets[i], b = sets[j]
    if (a.size < 3 || b.size < 3) continue
    let both = 0
    for (const w of a) if (b.has(w)) both++
    if (both / (a.size + b.size - both) < 0.7) continue
    out.set(`${all[i].kind}:${all[i].id}`, all[j].text)
    out.set(`${all[j].kind}:${all[j].id}`, all[i].text)
  }
  return out
}

export const lineOf = (c: Change) => `- ${c.text} <!-- ${c.date} · ${c.agent} -->  ^${c.id}`

function archiveLine(lines: string[], line: string, why: string) {
  const block = BLOCK.exec(line)?.[0].trim()
  // The block id has to stay last, or Obsidian no longer sees it.
  const kept = block ? `${line.replace(BLOCK, '')} <!-- ${why} -->  ${block}` : `${line.replace(/\s+$/, '')} <!-- ${why} -->`
  if (!walk(lines).some((l) => l.heading && l.archived)) lines.push('', '## Archive', '')
  lines.push(kept)
}

/** The same line, confirmed today. A line without its own block id keeps its name, which comes from its text. */
function redated(line: string, date: string) {
  if (/<!--[^>]*\d{4}-\d{2}-\d{2}/.test(line)) return line.replace(/(<!--[^>]*?)\d{4}-\d{2}-\d{2}/, `$1${date}`)
  const block = BLOCK.exec(line)?.[0].trim()
  return `${line.replace(BLOCK, '').replace(/\s+$/, '')} <!-- ${date} · owner -->${block ? `  ${block}` : ''}`
}

/** The file with the change in it, or null when the line to replace is no longer there. The rest stays as it was. */
export function apply(body: string, c: Change): string | null {
  const lines = body.replace(/\r\n/g, '\n').replace(/\n+$/, '').split('\n')
  if (lines.length === 1 && !lines[0]) lines.pop()
  // Frontmatter is carried over untouched, and never searched.
  const skip = lines.length - withoutFrontmatter(lines.join('\n')).split('\n').length
  const head = lines.splice(0, Math.max(0, skip))
  if (c.op) {
    const at = walk(lines).findIndex((l) => !l.archived && entry(l.line, c.kind, l.section)?.id === c.replaces)
    if (at < 0) return null
    if (c.op === 'keep') lines[at] = redated(lines[at], c.date)
    else {
      const line = lines.splice(at, 1)[0]
      archiveLine(lines, line, `archived ${c.date}`)
    }
    return [...head, ...lines].join('\n').replace(/^\n+/, '') + '\n'
  }
  let old = ''
  if (c.replaces) {
    const at = walk(lines).findIndex((l) => !l.archived && entry(l.line, c.kind, l.section)?.id === c.replaces)
    if (at < 0) return null
    old = lines.splice(at, 1)[0]
  }
  const map = walk(lines)
  const archive = map.findIndex((l) => l.heading && l.archived)
  const end = archive < 0 ? lines.length : archive
  /** After the last line with text before `to`. */
  const after = (to: number) => { let i = to; while (i > 0 && !lines[i - 1].trim()) i--; return i }
  if (c.kind === 'project') {
    const name = c.project.toLowerCase()
    const start = map.findIndex((l) => !l.archived && /^##\s/.test(l.line) && l.section.toLowerCase() === name)
    if (start < 0) lines.splice(after(end), 0, '', `## ${c.project}`, '', lineOf(c))
    else {
      let next = start + 1
      while (next < end && !/^#{1,2}\s/.test(lines[next])) next++
      lines.splice(after(next), 0, lineOf(c))
    }
  } else lines.splice(after(end), 0, lineOf(c))
  if (old) archiveLine(lines, old, `replaced ${c.date} by ^${c.id}`)
  return [...head, ...lines].join('\n').replace(/^\n+/, '') + '\n'
}

/** Words of the query found in the line, its project and its kind. Best first. */
export function search(all: Entry[], query: string, limit = 20): Entry[] {
  const words = [...new Set(query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1))].slice(0, 12)
  if (!words.length) return all.slice(0, limit)
  return all.map((e) => { const text = `${e.text} ${e.project} ${e.kind}`.toLowerCase(); return { e, score: words.filter((w) => text.includes(w)).length } })
    .filter((h) => h.score).sort((a, b) => b.score - a.score).slice(0, limit).map((h) => h.e)
}

/** Starter files for a new vault folder. */
export const starters: Record<'USER.md' | 'PERSONA.md', string> = {
  'USER.md': `# About me

- Name:
- Role:
- Languages: reply in the language I write in.
- Stack:
- Time zone:
`,
  'PERSONA.md': `# How agents should work with me

- Talk to me as a peer and skip the basics.
- Show trade-offs with numbers.
- Ask at most three questions at a time, each with a recommended default.
`,
}
