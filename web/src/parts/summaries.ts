// Counts that a Hub widget and its page both show, so the two never tell a different story.
import { type Mark, number } from '../format'
import { t } from '../i18n'
import type { KanbanComputers, Tools, Vault } from '../types'
import { type FlowData, type Row, type RowPart, shade } from '../ui/plot'

export type Step = { id: string; name: string; mark?: Mark }
/** Runs as a flow through named steps. Each step but the last keeps its largest names and counts the rest as one. */
export function flow(runs: Step[][], keep: number): FlowData {
  const last = (runs[0]?.length ?? 0) - 1
  const kept = Array.from({ length: last + 1 }, (_, i) => {
    const n = new Map<string, number>()
    for (const r of runs) n.set(r[i].id, (n.get(r[i].id) ?? 0) + 1)
    const ids = [...n].sort((a, b) => b[1] - a[1]).map(([id]) => id)
    return new Set(i < last && ids.length > keep ? ids.slice(0, keep - 1) : ids)
  })
  const nodes = new Map<string, FlowData['nodes'][number]>(), links = new Map<string, FlowData['links'][number]>()
  for (const r of runs) {
    const path = r.map((s, step) => {
      const known = kept[step].has(s.id)
      const id = `${step}:${known ? s.id : ' other'}`
      if (!nodes.has(id)) nodes.set(id, { id, step, name: known ? s.name : t('widget.other'), mark: s.mark })
      return id
    })
    for (let i = 1; i < path.length; i++) {
      const key = `${path[i - 1]} ${path[i]}`, was = links.get(key)
      if (was) was.value++
      else links.set(key, { from: path[i - 1], to: path[i], value: 1 })
    }
  }
  return { nodes: [...nodes.values()], links: [...links.values()] }
}

export type RunState = 'waiting' | 'running' | 'done' | 'failed' | 'stopped'
export const runState = (s: string): RunState => (s === 'queued' || s === 'waiting' ? 'waiting' : s === 'running' || s === 'done' || s === 'failed' ? s : 'stopped')
export const runName = { waiting: 'widget.runStateWaiting', running: 'widget.runStateRunning', done: 'widget.runStateDone', failed: 'widget.runStateFailed', stopped: 'widget.runStateStopped' } as const

export type ThreadState = 'waiting' | 'running' | 'failed' | 'idle' | 'done'
export function threadState(status: string): ThreadState {
  if (status === 'waiting' || status === 'failed' || status === 'idle') return status
  return ['running', 'starting', 'queued', 'preparing'].includes(status) ? 'running' : 'done'
}
const threadLook = {
  failed: { name: 'widget.runStateFailed', color: 'var(--dng)', mark: 'danger' }, waiting: { name: 'widget.t3Waiting', color: 'var(--wrn)', mark: 'warn' },
  running: { name: 'widget.t3Running', color: 'var(--g1)' }, idle: { name: 'widget.t3Idle', color: 'var(--g3)' }, done: { name: 'widget.t3Done', color: 'var(--ch-muted)' },
} as const
/** The threads by state, what needs the owner first. */
export const threadParts = (threads: { status: string }[]): RowPart[] => (Object.keys(threadLook) as ThreadState[]).map((id) => {
  const { name, ...look } = threadLook[id]
  return { id, name: t(name), value: threads.filter((x) => threadState(x.status) === id).length, ...look }
})

export type Verdict = Tools['tools'][number]['verdict']
/** What the hub does with each tool. Review and block are states of trouble, the others are choices. */
export const verdictParts = (tools: { verdict: Verdict }[]): RowPart[] => ([
  ['block', 'widget.verdictBlock', 'var(--dng)', 'danger'], ['review', 'widget.verdictReview', 'var(--wrn)', 'warn'],
  ['allow', 'widget.verdictAllow', 'var(--g1)', undefined], ['ask', 'widget.verdictAsk', 'var(--g3)', undefined],
] as const).map(([id, name, color, mark]) => ({ id, name: t(name), value: tools.filter((x) => x.verdict === id).length, color, mark }))

/** Tools by account, the largest first. */
export const toolRows = (d: Tools): Row[] => {
  const tools = d.tools.filter((x) => x.state !== 'gone')
  return [...new Set(tools.map((x) => x.connection))]
    .map((id) => ({ id, own: tools.filter((x) => x.connection === id) }))
    .sort((a, b) => b.own.length - a.own.length)
    .map(({ id, own }) => ({ id, name: d.connections.find((c) => c.id === id)?.name ?? id, text: number(own.length), parts: verdictParts(own) }))
}

export type Stats = { done: number; active: number; failed: number; stopped: number }
export const runParts = (s: Stats): RowPart[] => [
  { id: 'failed', name: t('widget.runStateFailed'), value: s.failed, color: 'var(--dng)', mark: 'danger' },
  { id: 'active', name: t('widget.runStateRunning'), value: s.active, color: 'var(--g1)' },
  { id: 'done', name: t('widget.runStateDone'), value: s.done, color: 'var(--g3)' },
  { id: 'stopped', name: t('widget.runStateStopped'), value: s.stopped, color: 'var(--ch-muted)' },
]
export const machineStats = (m: KanbanComputers['machines'][number]) =>
  m.stats.reduce<Stats>((n, s) => ({ done: n.done + s.done, active: n.active + s.active, failed: n.failed + s.failed, stopped: n.stopped + s.stopped }), { done: 0, active: 0, failed: 0, stopped: 0 })

/** The last step of a run in a flow. */
export const endStep = (s: RunState): Step => ({ id: s, name: t(runName[s]), mark: s === 'failed' ? 'danger' : s === 'waiting' ? 'warn' : undefined })

/** The cards of a board by stage, what is stuck first. */
export function stageParts(cards: { status: string }[]): RowPart[] {
  const count = (...of: string[]) => cards.filter((c) => of.includes(c.status)).length
  return [
    { id: 'failed', name: t('widget.stageFailed'), value: count('failed'), color: 'var(--dng)', mark: 'danger' },
    { id: 'blocked', name: t('widget.stageBlocked'), value: count('blocked', 'waiting_input'), color: 'var(--wrn)', mark: 'warn' },
    { id: 'active', name: t('widget.stageActive'), value: count('in_progress'), color: shade(0) },
    { id: 'review', name: t('widget.stageReview'), value: count('review'), color: shade(1) },
    { id: 'todo', name: t('widget.stageTodo'), value: count('todo'), color: shade(2) },
    { id: 'backlog', name: t('widget.stageBacklog'), value: count('backlog'), color: shade(3) },
    { id: 'done', name: t('widget.stageDone'), value: count('done'), color: 'var(--ch-muted)' },
  ]
}

/** All problems of each check. A check without a look for leaks keeps the last number that is known. */
export function vaultTotals(checks: Vault['checks']): { date: Date; value: number }[] {
  let leaked = 0
  return [...checks].sort((a, b) => a.at - b.at).map((c) => {
    leaked = c.leaked ?? leaked
    return { date: new Date(c.at * 1000), value: leaked + c.reused + c.weak + c.old + c.plain_http + c.no_totp }
  })
}
