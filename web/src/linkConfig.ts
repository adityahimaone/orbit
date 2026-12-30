// link.json as Orbit edits it. The page and the Worker both use this, and
// internal/link/edit.go has the same rule for what a passkey signs.

export type LinkServer = { name: string; command?: string[]; env?: Record<string, string>; secrets?: string[]; url?: string; socket?: string; path?: string; bearer?: string; tools: string[] }
export type LinkWorkspace = { id: string; path: string; harness: string[]; permission?: string; checks?: string[]; setup?: string[]; push?: boolean; merge?: boolean; ask?: boolean; office?: string; herdr?: boolean }
export type LinkPower = { id: string; device: string; on?: string[]; shutdown?: string[]; cut?: string[]; live?: string[]; energy?: string[]; tariff?: number }
export type LinkTerminal = { id: string; device: string; ssh: string }
export type LinkProbe = { device: string; ssh: string }
export type LinkFile = {
  servers?: LinkServer[]
  runs?: { parallel?: number; minutes?: number; idle?: number; workspaces: LinkWorkspace[] }
  power?: LinkPower[]
  terminals?: LinkTerminal[]
  metrics?: boolean
  probes?: LinkProbe[]
}

export type LinkOpened = { visit: string; text: string; hash: string; direct: boolean; writable: boolean; keys: string[]; old: string[]; waiting: boolean; missing?: string[]; public_key: string; find?: boolean }
export type LinkChange = { part: string; name?: string; kind: 'added' | 'removed' | 'changed'; fields?: string[]; opens?: boolean }
export type LinkPlan = { problem: string } | { problem?: undefined; nonce: string; changes: LinkChange[]; missing: string[]; waits: boolean }

/** Its SHA-256 is the challenge: this computer, this one time, the version it replaces and the new one. */
export const challengeText = (publicKey: string, nonce: string, base: string, hash: string) => `orbit-link-config-1\n${publicKey}\n${nonce}\n${base}\n${hash}`

/** Folders a computer found, see internal/link/find.go. */
export type LinkFound = { paths: string[]; hidden: number; more: boolean }

/** The most folders link.json takes, as internal/link/runs.go has it. */
export const MAX_FOLDERS = 30

/** A name for a folder that is new to the file: its own name, with a number if that is taken. */
export function folderId(path: string, taken: string[]): string {
  const last = path.split(/[\\/]/).filter(Boolean).pop() ?? ''
  const base = last.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36).replace(/-+$/, '') || 'folder'
  let id = base
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`
  return id
}

/** The file with these folders added. Claude Code may edit in them, and nothing more until the owner says so. */
export function addFolders(f: LinkFile, paths: string[]): LinkFile {
  const workspaces = [...(f.runs?.workspaces ?? [])]
  for (const path of paths) workspaces.push({ id: folderId(path, workspaces.map((w) => w.id)), path, harness: ['claude'], permission: 'accept-edits' })
  return { ...f, runs: { ...f.runs, workspaces } }
}

export const write = (file: LinkFile) => JSON.stringify(file, null, 2) + '\n'

/** The file, or null when the text is not a JSON object. */
export function parse(text: string): LinkFile | null {
  try {
    const v = JSON.parse(text)
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null
  } catch { return null }
}

/** Says why the forms can not show this file. Types only: the computer checks the rest. */
export function shaped(f: LinkFile): boolean {
  const list = (v: unknown, ok: (x: any) => boolean = (x) => typeof x === 'string') => v === undefined || (Array.isArray(v) && v.every(ok))
  const text = (o: any, ...keys: string[]) => keys.every((k) => o[k] === undefined || typeof o[k] === 'string')
  const row = (ok: (x: any) => boolean) => (x: any) => !!x && typeof x === 'object' && !Array.isArray(x) && ok(x)
  return list(f.servers, row((s) => text(s, 'name', 'url', 'socket', 'path', 'bearer') && list(s.command) && list(s.secrets) && list(s.tools) && (s.env === undefined || row((e) => Object.values(e).every((v) => typeof v === 'string'))(s.env))))
    && (f.runs === undefined || row((r) => Array.isArray(r.workspaces) && list(r.workspaces, row((w) => text(w, 'id', 'path', 'permission') && list(w.harness) && list(w.checks))))(f.runs))
    && list(f.power, row((p) => text(p, 'id', 'device') && [p.on, p.shutdown, p.cut, p.live, p.energy].every((v) => list(v))))
    && list(f.terminals, row((t) => text(t, 'id', 'device', 'ssh')))
    && list(f.probes, row((p) => text(p, 'device', 'ssh')))
}

const lines = (v?: string[]) => v?.map((s) => s.trim()).filter(Boolean)

/** Takes out what forms leave behind: empty lines, empty settings and empty lists. */
export function tidy(f: LinkFile): LinkFile {
  const drop = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== '' && !(Array.isArray(v) && !v.length) && !(v && typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length))) as T
  const out: LinkFile = { ...f, servers: (f.servers ?? []).map((s) => ({ ...drop({ ...s, secrets: lines(s.secrets), command: lines(s.command), tools: [] }), tools: lines(s.tools) ?? [] })) }
  if (f.runs) out.runs = { ...f.runs, workspaces: f.runs.workspaces.map(({ checks, ...w }) => ({ ...w, path: w.path.trim(), ...(lines(checks)?.length ? { checks: lines(checks) } : {}) })) }
  if (!out.runs?.workspaces.length) delete out.runs
  if (f.power) out.power = f.power.map((p) => drop({ ...p, on: lines(p.on), shutdown: lines(p.shutdown), cut: lines(p.cut), live: lines(p.live), energy: lines(p.energy) }))
  for (const k of ['power', 'terminals', 'probes'] as const) if (!out[k]?.length) delete out[k]
  return out
}
