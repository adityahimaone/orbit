// Handing a card to a harness: which cards can start, where they run, and when a move starts them.
import type { CardMode, CardStatus } from './kanban.ts'
import type { KanbanTargets } from './types.ts'

export type Target = { machine: string; workspace: string; harness: string; model: string; effort: string }
type Carded = Target & { mode: CardMode; status: CardStatus }

export const targeted = (c: Carded) => c.mode === 'managed' && !!c.machine && !!c.workspace && !!c.harness

/** Moving to To do hands the card over. Pulling a card back from a run or a question does not. */
export const startsOnMove = (c: Carded, to: CardStatus) => to === 'todo' && ['backlog', 'review', 'failed'].includes(c.status) && targeted(c)

export const targetOf = ({ machine, workspace, harness, model, effort }: Target): Target => ({ machine, workspace, harness, model, effort })

export type Place = { key: string; id: string; name: string | null; online: boolean; w: KanbanTargets['machines'][number]['workspaces'][number] }

/** What the computers that could take this run say about a harness. Undefined: none has listed it. */
export function harnessInfo(machines: KanbanTargets['machines'], machine: string, harness: string) {
  const list = (machine === 'auto' ? machines.filter((m) => m.online) : machines.filter((m) => m.id === machine))
    .flatMap((m) => m.harnesses?.filter((h) => h.id === harness) ?? [])
  if (!list.length) return undefined
  return {
    models: [...new Map(list.flatMap((h) => h.models).map((m) => [m.id, m])).values()],
    // For "any computer" only what each of them takes.
    efforts: list[0].efforts.filter((e) => list.every((h) => h.efforts.includes(e))),
  }
}

/** Every folder of every computer, and "any computer" for a folder that several offer. `name` is null for those. */
export function places(machines: KanbanTargets['machines']): Place[] {
  const each = machines.flatMap((m) => m.workspaces.map((w) => ({ key: `${m.id}/${w.id}`, id: m.id, name: m.name, online: m.online, w })))
  const any = [...new Set(each.map((x) => x.w.id))].map((id) => each.filter((x) => x.w.id === id)).filter((g) => g.length > 1).map((g) => {
    const on = g.filter((x) => x.online)
    return { key: `auto/${g[0].w.id}`, id: 'auto', name: null, online: !!on.length, w: { ...g[0].w, harness: [...new Set((on.length ? on : g).flatMap((x) => x.w.harness))] } }
  })
  return [...each, ...any]
}
