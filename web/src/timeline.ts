// One row per task over time, made from its runs.
export type TimelineRun = { id: string; card_id: string; board_id: string; board: string; title: string; status: string; harness: string; state: string; created_at: number; started_at: number; ended_at: number; approved_at: number; pushed_at: number; done: number; total: number }
export type Milestone = { at: number; kind: 'finished' | 'failed' | 'approved' | 'pushed' }
export type TimelineRow = { card: string; board_id: string; board: string; title: string; status: string; harness: string; runs: number; from: number; to: number; live: boolean; progress: number | null; done: number; total: number; milestones: Milestone[] }

export const zooms = { hours: 8 * 3600, days: 4 * 86400, weeks: 28 * 86400 } as const
export type Zoom = keyof typeof zooms | 'fit'

const running = (r: TimelineRun) => r.state === 'queued' || r.state === 'running'

/** Rows in the order the tasks started. Progress is the latest run's own plan, never a typed number. */
export function rowsOf(runs: TimelineRun[], now: number): TimelineRow[] {
  const by = new Map<string, TimelineRun[]>()
  for (const r of [...runs].sort((a, b) => a.created_at - b.created_at)) by.set(r.card_id, [...(by.get(r.card_id) ?? []), r])
  return [...by.values()].map((all) => {
    const last = all[all.length - 1]
    const live = running(last)
    const from = Math.min(...all.map((r) => r.started_at || r.created_at))
    const to = live ? now : Math.max(...all.map((r) => r.ended_at || r.started_at || r.created_at))
    const milestones = all.flatMap((r): Milestone[] => [
      ...(r.ended_at ? [{ at: r.ended_at, kind: r.state === 'done' ? ('finished' as const) : ('failed' as const) }] : []),
      ...(r.approved_at ? [{ at: r.approved_at, kind: 'approved' as const }] : []),
      ...(r.pushed_at ? [{ at: r.pushed_at, kind: 'pushed' as const }] : []),
    ])
    const progress = last.total ? last.done / last.total : last.state === 'done' ? 1 : null
    return { card: last.card_id, board_id: last.board_id, board: last.board, title: last.title, status: last.status, harness: last.harness, runs: all.length, from, to: Math.max(from, to), live, progress, done: last.done, total: last.total, milestones }
  })
}

/** The span that is shown. It ends a little after now, or holds every row for "fit". */
export function span(zoom: Zoom, rows: TimelineRow[], now: number, end: number): [number, number] {
  if (zoom !== 'fit') return [end - zooms[zoom], end]
  const from = rows.length ? Math.min(...rows.map((r) => r.from)) : now - zooms.hours
  const pad = Math.max(60, (now - from) * 0.06)
  return [from - pad, now + pad]
}

/** Where a moment stands, in percent of the span. */
export const at = (time: number, [from, to]: [number, number]) => ((time - from) / (to - from)) * 100

/** A length of time in two units at most, so that 38 seconds is not "0 minutes". */
export function short(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  if (s < 60) return `${s} s`
  if (s < 3600) return `${Math.floor(s / 60)} m ${s % 60} s`
  if (s < 86400) return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} m`
  return `${Math.floor(s / 86400)} d ${Math.floor((s % 86400) / 3600)} h`
}
