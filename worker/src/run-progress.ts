// How far a run is, in a few numbers for the board. The full output stays in the object of the computer.
import type { RunEvent } from './link.ts'

export type Progress = {
  /** What it does now. */
  now?: string
  /** Steps of its own plan. */
  done?: number; total?: number
  tools?: number
  add?: number; del?: number; files?: number
  passed?: number; failed?: number
  /** Files whose lines the computer left out of the changes. */
  omitted?: number
  /** The changed files, the first of them, to tell which cards touch the same ones. */
  paths?: string[]
  /** When the approved branch was merged, or applied without a commit. */
  merged?: number; applied?: number
  /** The branch a merge did not fit into, empty for what the folder has checked out. */
  conflict?: string
  /** Not every changed file is listed. */
  cut?: boolean
  /** When it was last heard of, to the minute, so that it is not written for every line. */
  at?: number
  /** The last piece of the changes ended inside a line. */
  mid?: boolean
  /** Permissions it waits for. */
  asks?: { id: string; tool: string }[]
}

const PATHS = 60

/** What the page has to see at once. The rest can wait a few seconds. */
export const urgent = (e: RunEvent) => ['plan', 'check', 'ask', 'answered', 'diff', 'done'].includes(e.kind)

export function progressOf(before: Progress, events: RunEvent[]): Progress {
  const p = { ...before }
  for (const e of events) {
    if (e.at) p.at = Math.max(p.at ?? 0, e.at - (e.at % 60))
    if (e.kind === 'tool') {
      p.tools = (p.tools ?? 0) + 1
      p.now = `${e.tool ?? ''} ${(e.text ?? '').split('\n')[0]}`.trim().slice(0, 120)
    } else if (e.kind === 'plan' && e.steps?.length) {
      p.total = e.steps.length
      p.done = e.steps.filter((s) => s.state === 'completed').length
    } else if (e.kind === 'check') {
      if (e.ok) p.passed = (p.passed ?? 0) + 1
      else p.failed = (p.failed ?? 0) + 1
    } else if (e.kind === 'ask' && e.ask) p.asks = [...(p.asks ?? []), { id: e.ask, tool: e.tool ?? '' }].slice(-10)
    else if (e.kind === 'answered') p.asks = p.asks?.filter((a) => a.id !== e.ask)
    else if (e.kind === 'diff') {
      const text = e.text ?? ''
      for (const line of text.split('\n').slice(p.mid ? 1 : 0)) {
        if (line.startsWith('diff --git ')) {
          p.files = (p.files ?? 0) + 1
          // Nothing is renamed, so both halves are the same name.
          const both = line.slice(13)
          if (line.startsWith('diff --git a/') && (p.paths?.length ?? 0) < PATHS) p.paths = [...(p.paths ?? []), both.slice(0, (both.length - 3) / 2).slice(0, 200)]
        }
        else if (line.startsWith('… the diff goes on')) p.cut = true
        else if (line.startsWith('orbit-omitted: ')) {
          const [add, del] = line.slice(15).split(' ').map((n) => Number(n) || 0)
          p.omitted = (p.omitted ?? 0) + 1
          p.add = (p.add ?? 0) + add
          p.del = (p.del ?? 0) + (del ?? 0)
        }
        else if (line.startsWith('+') && !line.startsWith('+++ ')) p.add = (p.add ?? 0) + 1
        else if (line.startsWith('-') && !line.startsWith('--- ')) p.del = (p.del ?? 0) + 1
      }
      if (text && !text.endsWith('\n')) p.mid = true
      else delete p.mid
    } else if (e.kind === 'done') { delete p.now; delete p.asks; delete p.mid }
  }
  if (!p.asks?.length) delete p.asks
  return p
}
