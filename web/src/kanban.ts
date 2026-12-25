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
