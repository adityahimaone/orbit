// Handing a card to a harness: which cards can start, where they run, and when a move starts them.
import type { CardMode, CardStatus } from './kanban.ts'
import { modelsOf } from './models'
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
    models: modelsOf(harness, [...new Map(list.flatMap((h) => h.models).map((m) => [m.id, m])).values()]),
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

type Machines = KanbanTargets['machines']
export const NO_TARGET: Target = { machine: '', workspace: '', harness: '', model: '', effort: '' }
/** The model and effort that were last used with each harness. */
export type Habits = Record<string, { model: string; effort: string }>

/** A model of another harness, chosen for this one: the name of the harness it belongs to. */
export function foreign(machines: Machines, v: Target): string {
  const lists = (h: string) => harnessInfo(machines, v.machine, h)?.models ?? []
  if (!v.model || !lists(v.harness).length || lists(v.harness).some((m) => m.id === v.model)) return ''
  const all = new Set(machines.flatMap((m) => m.harnesses?.map((h) => h.id) ?? []))
  return [...all].find((h) => h !== v.harness && lists(h).some((m) => m.id === v.model)) ?? ''
}

/** Model and effort as far as the harness there takes them. A model it does not list may have been typed on purpose. */
function fits(machines: Machines, v: Target): Target {
  const info = harnessInfo(machines, v.machine, v.harness)
  return { ...v, model: foreign(machines, v) ? '' : v.model, effort: info && !info.efforts.includes(v.effort) ? '' : v.effort }
}

/** Takes what is offered now: the chosen value where it still fits, else the first that does. */
export function fitTarget(machines: Machines, v: Target): Target {
  const all = places(machines)
  const at = all.find((x) => x.id === v.machine && x.w.id === v.workspace)
    ?? all.find((x) => x.id === v.machine) ?? all.find((x) => x.online) ?? all[0]
  if (!at) return NO_TARGET
  const harness = at.w.harness.includes(v.harness) ? v.harness : at.w.harness[0]
  const same = harness === v.harness
  return fits(machines, { machine: at.id, workspace: at.w.id, harness, model: same ? v.model : '', effort: same ? v.effort : '' })
}

/**
 * One choice was changed; the ones after it follow. Another harness never keeps the model of the
 * one before: it takes what it was last used with. Another workspace starts from its own defaults.
 */
export function retarget(machines: Machines, from: Target, next: Partial<Target>, habits: Habits = {}): Target {
  if (next.machine === '') return NO_TARGET
  const to = fitTarget(machines, { ...from, ...next })
  const moved = to.machine !== from.machine || to.workspace !== from.workspace
  const set = moved ? places(machines).find((x) => x.id === to.machine && x.w.id === to.workspace)?.w.defaults : undefined
  if (set?.harness) return fitTarget(machines, { ...to, ...set })
  return to.harness === from.harness ? to : fits(machines, { ...to, ...(habits[to.harness] ?? { model: '', effort: '' }) })
}
