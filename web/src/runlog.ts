// The output of a run, made readable: tool calls in a row are one line, and time is told per phase.
import type { KanbanRunEvent } from './types'

export type Line =
  | { kind: 'said'; seq: number; text: string }
  | { kind: 'note'; seq: number; code: string }
  | { kind: 'tools'; seq: number; calls: { seq: number; tool: string; text: string }[]; counts: [string, number][] }

/** Text that came in pieces is one block. Calls with nothing said between them are one group. */
export function lines(events: KanbanRunEvent[]): Line[] {
  const out: Line[] = []
  for (const e of events) {
    const last = out[out.length - 1]
    if (e.kind === 'text') {
      if (last?.kind === 'said') last.text += e.text ?? ''
      else if (e.text?.trim()) out.push({ kind: 'said', seq: e.seq, text: e.text })
    } else if (e.kind === 'note') out.push({ kind: 'note', seq: e.seq, code: e.code ?? '' })
    else if (e.kind === 'tool') {
      const call = { seq: e.seq, tool: e.tool ?? '', text: e.text ?? '' }
      if (last?.kind === 'tools') last.calls.push(call)
      else out.push({ kind: 'tools', seq: e.seq, calls: [call], counts: [] })
    }
  }
  for (const l of out) {
    if (l.kind !== 'tools') continue
    const n = new Map<string, number>()
    for (const c of l.calls) n.set(c.tool, (n.get(c.tool) ?? 0) + 1)
    l.counts = [...n].sort((a, b) => b[1] - a[1])
  }
  return out
}

export type Phase = { id: 'queued' | 'setup' | 'working' | 'checks'; seconds: number }

/** How long each part of a run took, from the times of its events. A part that did not happen is left out. */
export function phases(events: KanbanRunEvent[], created: number, started: number, ended: number, now: number): Phase[] {
  if (!started) return []
  const end = ended || now
  const first = events.find((e) => e.kind === 'tool' || e.kind === 'text' || e.kind === 'plan')?.at
  const checks = events.find((e) => e.kind === 'check')?.at
  const out: Phase[] = [
    { id: 'queued', seconds: started - created },
    { id: 'setup', seconds: (first ?? end) - started },
    { id: 'working', seconds: first ? (checks ?? end) - first : 0 },
    { id: 'checks', seconds: checks ? end - checks : 0 },
  ]
  return out.filter((p) => p.seconds > 0)
}
