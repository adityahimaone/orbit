// The rules of the kanban, shared with the Worker. They are the ones of Switchyard Studio.
export const statuses = ['backlog', 'todo', 'blocked', 'in_progress', 'waiting_input', 'review', 'done', 'failed'] as const
export type CardStatus = (typeof statuses)[number]
/** `managed` follows the order of a harness run. A `tracker` card goes wherever its owner puts it. */
export const modes = ['tracker', 'managed'] as const
export type CardMode = (typeof modes)[number]
/** Columns a new card can start in. The others say what happened to a card. */
export const startable: readonly CardStatus[] = ['backlog', 'todo', 'in_progress']

const allowed: Record<CardStatus, readonly CardStatus[]> = {
  backlog: ['todo'],
  todo: ['backlog', 'blocked', 'waiting_input', 'in_progress'],
  blocked: ['todo', 'waiting_input'],
  in_progress: ['review', 'waiting_input', 'todo', 'blocked', 'failed'],
  waiting_input: ['todo', 'in_progress', 'blocked', 'review', 'failed'],
  review: ['done', 'todo', 'waiting_input'],
  failed: ['todo', 'waiting_input'],
  done: [],
}

/** Staying in the same column is a change of order, which is always fine. */
export const canMove = (mode: CardMode, from: CardStatus, to: CardStatus) => mode === 'tracker' || from === to || allowed[from].includes(to)

export const MAX_LABELS = 8
export const labelsOf = (text: string) => [...new Set(text.split(',').map((l) => l.trim()).filter(Boolean))]

type Placed = { id: string; status: CardStatus }
/** The list as it will look after a move, to show it before the server has answered. */
export function place<T extends Placed>(cards: T[], id: string, status: CardStatus, before: string | null): T[] {
  const card = cards.find((c) => c.id === id)
  if (!card || before === id) return cards
  const rest = cards.filter((c) => c.id !== id)
  const at = before === null ? -1 : rest.findIndex((c) => c.id === before)
  const next = { ...card, status }
  return at < 0 ? [...rest, next] : [...rest.slice(0, at), next, ...rest.slice(at)]
}

/** The columns of the board: what the agent is doing. Each holds some of the states a card is stored with. */
export const groups = [
  { id: 'backlog', holds: ['backlog'], drop: 'backlog' },
  { id: 'ready', holds: ['todo', 'blocked'], drop: 'todo' },
  { id: 'running', holds: ['in_progress'], drop: 'in_progress' },
  { id: 'review', holds: ['review'], drop: 'review' },
  { id: 'input', holds: ['waiting_input'], drop: 'waiting_input' },
  { id: 'done', holds: ['done', 'failed'], drop: 'done' },
] as const satisfies readonly { id: string; holds: readonly CardStatus[]; drop: CardStatus }[]
export type Group = (typeof groups)[number]

/** A run that waits for a permission needs the owner, although its card is still in progress. */
export const groupOf = (status: CardStatus, asks: boolean): Group['id'] => (status === 'in_progress' && asks ? 'input' : groups.find((g) => (g.holds as readonly CardStatus[]).includes(status))!.id)

/** Where a card goes when it is dropped on a column: it keeps its state when the column holds it. */
export const dropped = (group: Group, from: CardStatus): CardStatus => ((group.holds as readonly CardStatus[]).includes(from) ? from : group.drop)

/** A run with no event for this long is called stuck. */
export const STUCK_AFTER = 5 * 60
export const quietFor = (at: number | undefined, started: number, now: number) => (started ? Math.max(0, now - Math.max(at ?? 0, started)) : 0)

type Ran = { id: string; title: string; status: CardStatus; run?: { machine: string; workspace: string; approved_at: number; progress: { paths?: string[]; merged?: number; applied?: number } } | null }
/** A change that is still on its own: not yet brought into the folder. */
const unlanded = (c: Ran) => !!c.run && !c.run.progress.merged && !c.run.progress.applied && (c.status === 'review' || c.status === 'in_progress' || (c.status === 'done' && !!c.run.approved_at))

/** For each card, the other open cards of the same folder that changed one of the same files. */
export function overlaps(cards: Ran[]) {
  const touched = new Map<string, Ran[]>()
  for (const c of cards.filter(unlanded)) {
    for (const path of c.run!.progress.paths ?? []) {
      const key = `${c.run!.machine}/${c.run!.workspace}/${path}`
      touched.set(key, [...(touched.get(key) ?? []), c])
    }
  }
  const out = new Map<string, string[]>()
  for (const group of touched.values()) {
    for (const c of group) {
      const others = group.filter((x) => x.id !== c.id).map((x) => x.title)
      if (others.length) out.set(c.id, [...new Set([...(out.get(c.id) ?? []), ...others])])
    }
  }
  return out
}

/** The approved branches that wait to be merged, oldest work first. */
export const mergeQueue = <T extends Ran & { updated_at: number }>(cards: T[]) => cards.filter((c) => c.status === 'done' && !!c.run?.approved_at && !c.run.progress.merged && !c.run.progress.applied).sort((a, b) => a.updated_at - b.updated_at)
