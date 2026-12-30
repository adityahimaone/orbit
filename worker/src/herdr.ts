// Claude Code sessions that the owner runs by hand in Herdr (herdr.dev), as orbit-link reports
// them for the folders marked "herdr". Read only: nothing here reaches back to a terminal. A
// report lives in the computer's Durable Object, never in D1.

import type { Registry } from './registry.ts'

export type HerdrFile = { path: string; add: number; del: number; new?: boolean }
export type HerdrSession = { id: string; folder: string; branch: string; state: string; kind: string; turn: number; since: number; files: HerdrFile[]; more: number; no_diff: boolean }
export type HerdrReport = { herdr: 'ok' | 'absent' | 'off'; sessions: HerdrSession[] }

const STATES = ['idle', 'working', 'blocked', 'done', 'error']
const KINDS = ['permission', 'question', 'auth']

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '')
const count = (v: unknown) => (Number.isInteger(v) && (v as number) > 0 ? Math.min(v as number, 1e7) : 0)
const list = (v: unknown, max: number) => (Array.isArray(v) ? (v.slice(0, max) as Record<string, unknown>[]).filter((x) => !!x && typeof x === 'object') : [])

/** Only what is named here is kept, whatever a computer sends. */
export function herdrReport(m: Record<string, unknown>): HerdrReport | null {
  if (m.herdr !== 'ok' && m.herdr !== 'absent' && m.herdr !== 'off') return null
  const sessions = list(m.sessions, 30).map((s) => ({
    id: text(s.id, 40),
    folder: text(s.folder, 40),
    branch: text(s.branch, 200),
    state: STATES.includes(s.state as string) ? (s.state as string) : '',
    kind: KINDS.includes(s.kind as string) ? (s.kind as string) : '',
    turn: count(s.turn),
    since: Number.isInteger(s.since) && (s.since as number) > 0 ? (s.since as number) : 0,
    files: list(s.files, 100).map((f) => ({ path: text(f.path, 500), add: count(f.add), del: count(f.del), ...(f.new === true ? { new: true } : {}) })),
    more: count(s.more),
    no_diff: s.no_diff === true,
  })).filter((s) => s.id && s.folder && s.state)
  return { herdr: m.herdr, sessions }
}

export type HerdrMachine = HerdrReport & { machine: string; name: string; online: boolean; at: number }

/** The computers that share a folder with Herdr, also when they are away: then it is old. */
export async function herdrSessions(reg: Registry): Promise<HerdrMachine[]> {
  const { results } = await reg.db.prepare("SELECT id, name FROM machines WHERE enabled = 1 AND runs <> '' ORDER BY name").all<{ id: string; name: string }>()
  const all = await Promise.all(results.map(async (m) => {
    try {
      const res = await reg.env.LINK?.get(reg.env.LINK.idFromName(m.id)).fetch('https://link/herdr')
      const { online, report } = await res!.json<{ online: boolean; report: (HerdrReport & { at: number }) | null }>()
      return report && report.herdr !== 'off' ? { machine: m.id, name: m.name, online, ...report } : null
    } catch { return null }
  }))
  return all.filter((m) => !!m)
}
