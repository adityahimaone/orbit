// The diff of a run, file by file, and the notes a reviewer leaves on its lines.

export type FileDiff = { path: string; added: number; removed: number; lines: string[]; omitted?: boolean }
export type Note = { path: string; line: string; note: string; at?: number }

export function diffFiles(text: string): FileDiff[] {
  const files: FileDiff[] = []
  for (const line of text.replace(/\n$/, '').split('\n')) {
    const head = /^diff --git "?a\/.*?"? "?b\/(.*?)"?$/.exec(line)
    if (head) { files.push({ path: head[1], added: 0, removed: 0, lines: [] }); continue }
    const f = files[files.length - 1]
    if (!f) continue
    // The computer says how much changed, without the lines.
    const left = /^orbit-omitted: (\d+) (\d+)$/.exec(line)
    if (left) { f.omitted = true; f.added += Number(left[1]); f.removed += Number(left[2]); continue }
    if (line.startsWith('… the diff goes on')) continue
    f.lines.push(line)
    if (line.startsWith('+') && !line.startsWith('+++')) f.added++
    else if (line.startsWith('-') && !line.startsWith('---')) f.removed++
  }
  return files
}

/** A diff that was cut short does not show every file, so none can be left out of it. */
/** An office folder sends Orbit the file names and counts, with every hunk header emptied and no lines. */
export const bared = (text: string) => /^@@ @@$/m.test(text)

export const cutShort = (text: string) => text.includes('\n… the diff goes on')

export type Row = { l: string; old?: number; new?: number }
/** `range` is how orbit-link knows the hunk: line numbers only, never code. */
export type Hunk = { range: string; header: string; rows: Row[] }

export function hunksOf(f: FileDiff): Hunk[] {
  const out: Hunk[] = []
  let a = 0, b = 0
  for (const l of f.lines) {
    const head = /^@@ (-(\d+)(?:,\d+)? \+(\d+)(?:,\d+)?) @@/.exec(l)
    if (head) { out.push({ range: head[1], header: l, rows: [] }); a = Number(head[2]); b = Number(head[3]); continue }
    const rows = out[out.length - 1]?.rows
    if (!rows) continue
    if (l.startsWith('+')) rows.push({ l, new: b++ })
    else if (l.startsWith('-')) rows.push({ l, old: a++ })
    else if (l.startsWith('\\')) rows.push({ l })
    else rows.push({ l, old: a++, new: b++ })
  }
  return out
}

/** The two sides of a hunk: removed lines beside the lines that took their place. */
export function pairs(rows: Row[]): [Row | undefined, Row | undefined][] {
  const out: [Row | undefined, Row | undefined][] = []
  let gone: Row[] = [], came: Row[] = []
  const flush = () => {
    for (let i = 0; i < Math.max(gone.length, came.length); i++) out.push([gone[i], came[i]])
    gone = []; came = []
  }
  for (const r of rows) {
    if (r.l.startsWith('-')) gone.push(r)
    else if (r.l.startsWith('+')) came.push(r)
    else { flush(); if (!r.l.startsWith('\\')) out.push([r, r]) }
  }
  flush()
  return out
}

const GENERATED = /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|composer\.lock|Cargo\.lock|go\.sum|Gemfile\.lock|poetry\.lock)$|\.(min\.(js|css)|map|snap|tsbuildinfo)$|(^|\/)(dist|build|vendor|__generated__)\/|\.(gen|generated)\.\w+$|\.pb\.go$/
export const LARGE = 400
/** A file that starts folded: written by a tool, or too long to read at a glance. */
export const folded = (f: FileDiff) => (GENERATED.test(f.path) ? 'generated' : f.added + f.removed > LARGE ? 'large' : '')

const TEST = /(^|\/)(tests?|__tests__|spec)\/|[._-](test|spec)\.\w+$|_test\.go$/
const RISKS: [string, (f: FileDiff) => boolean][] = [
  ['secret', (f) => /(^|\/)\.env(\.|$)|\.(pem|key|p12|keystore)$|secret|credential/i.test(f.path)],
  ['auth', (f) => /auth|passkey|webauthn|session|crypto|permission|(^|[/_.-])(login|acl|cors|csp)([/_.-]|$)/i.test(f.path) && !TEST.test(f.path)],
  ['ci', (f) => /(^|\/)(\.github\/workflows\/|Dockerfile|docker-compose|wrangler\.(toml|jsonc?)|\.gitlab-ci\.yml)/.test(f.path)],
  ['migration', (f) => /(^|\/)(migrations?|migrate)\/|\.sql$/i.test(f.path)],
  ['deps', (f) => /(^|\/)(package\.json|go\.mod|Cargo\.toml|composer\.json|requirements\.txt|pyproject\.toml|Gemfile)$/.test(f.path)],
  // Lines that leave a test, or a whole test file.
  ['tests', (f) => TEST.test(f.path) && (f.removed > f.added || f.lines.some((l) => l.startsWith('deleted file')) || f.lines.some((l) => /^\+.*\b(it|test|describe)\.(skip|only)\b|^\+.*\bt\.Skip\(/.test(l)))],
]

/** What to look at first. Rules over paths and lines: it points, it does not judge. */
export const risks = (files: FileDiff[]) => RISKS.map(([code, is]) => ({ code, paths: files.filter(is).map((f) => f.path) })).filter((r) => r.paths.length)

/** What a review keeps: the files, and for a file with some hunks left out, the ones that stay. */
export function picked(files: string[], unticked: string[], ranges: Record<string, string[]>, dropped: Record<string, string[]>) {
  const hunks: { path: string; keep: string[] }[] = []
  const out = new Set(unticked)
  for (const path of files) {
    const all = ranges[path] ?? [], gone = dropped[path] ?? []
    const keep = all.filter((r) => !gone.includes(r))
    if (out.has(path) || keep.length === all.length) continue
    if (keep.length) hunks.push({ path, keep })
    else out.add(path)
  }
  const paths = files.filter((p) => !out.has(p))
  return { paths, hunks, left: files.length - paths.length + hunks.length }
}

const WORDS = new Set('as async await break case catch chan class const continue def default defer del do elif else enum export extends false final finally fn for from func function go if impl implements import in interface is let map match mod mut new nil none not null of or package pass pub raise range return select self static struct super switch this throw trait true try type typeof undefined use var void while with yield'.split(' '))
export type Token = { t: string; c?: 'k' | 's' | 'n' | 'c' }

/** Colours one line by itself: strings, comments, numbers and keywords. Small on purpose. */
export function tokens(line: string, path: string): Token[] {
  const hash = /\.(py|sh|bash|ya?ml|toml|rb|conf|env)$|Dockerfile$|Makefile$/.test(path)
  if (/\.(md|txt)$/.test(path)) return [{ t: line }]
  const re = new RegExp(`(${hash ? '#' : '//|/\\*'}.*$)|("(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*'|\`(?:\\\\.|[^\`\\\\])*\`)|(\\b\\d[\\d_.]*\\b)|([A-Za-z_]\\w*)`, 'g')
  const out: Token[] = []
  let last = 0
  for (let m = re.exec(line); m; m = re.exec(line)) {
    const c = m[1] ? 'c' : m[2] ? 's' : m[3] ? 'n' : WORDS.has(m[4].toLowerCase()) ? 'k' : undefined
    if (!c) continue
    if (m.index > last) out.push({ t: line.slice(last, m.index) })
    out.push({ t: m[0], c })
    last = m.index + m[0].length
  }
  if (last < line.length) out.push({ t: line.slice(last) })
  return out
}

/** Why work goes back, in words the harness reads. */
export const REASONS = { bug: 'It has bugs', tests: 'Tests are missing or weak', scope: 'It changes more than was asked', approach: 'The approach is wrong', unfinished: 'It is not finished', style: 'It does not follow the style of the code' } as const
export type Reason = keyof typeof REASONS

/** What goes back to the harness: the reasons, the words of the reviewer, then each note with its line. */
export const sendBack = (words: string, notes: Note[], reasons: Reason[] = []) =>
  [...reasons.map((r) => `- ${REASONS[r]}.`), words.trim(), ...notes.map((n) => `${n.path}${n.at ? `:${n.at}` : ''}: \`${n.line.slice(1).trim().slice(0, 120)}\` → ${n.note}`)].filter(Boolean).join('\n').slice(0, 4000)
