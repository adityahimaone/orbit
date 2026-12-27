import { harnessInfo, places, type Target } from '../delegate'
import { harnessName } from '../harness'
import { t, tx } from '../i18n'
import { useLive } from '../live'
import type { KanbanTargets } from '../types'
import { TextField } from '../ui/form'
import { Picker } from '../ui/picker'
import { HarnessDot } from './HarnessTag'

export const NO_TARGET: Target = { machine: '', workspace: '', harness: '', model: '', effort: '' }
const LAST = 'orbit.run.target'

/** What was chosen last time, to start from. */
export function lastTarget(): Target {
  try { return { ...NO_TARGET, ...JSON.parse(localStorage.getItem(LAST) ?? '{}') } } catch { return NO_TARGET }
}
export const keepTarget = (v: Target) => localStorage.setItem(LAST, JSON.stringify(v))

/** Takes what is offered now: the chosen value where it still fits, else the first that does. */
export function fitTarget(machines: KanbanTargets['machines'], v: Target): Target {
  const all = places(machines)
  const at = all.find((x) => x.id === v.machine && x.w.id === v.workspace)
    ?? all.find((x) => x.id === v.machine) ?? all.find((x) => x.online) ?? all[0]
  if (!at) return NO_TARGET
  const harness = at.w.harness.includes(v.harness) ? v.harness : at.w.harness[0]
  const same = harness === v.harness
  return { machine: at.id, workspace: at.w.id, harness, model: same ? v.model : '', effort: same ? v.effort : '' }
}

/**
 * Where a card is run: computer, workspace, harness, model and effort. Each list holds only
 * what the choice before it offers.
 */
export function KanbanTarget({ value, onChange, optional }: { value: Target; onChange: (v: Target) => void; optional?: boolean }) {
  const q = useLive<KanbanTargets>('/api/m/kanban/targets')
  const machines = q.data?.machines ?? []
  const all = places(machines)
  if (!all.length && !value.machine) return q.data ? <p className="m">{t('kanban.run.none')}</p> : null

  const computers = [...new Map(all.map((x) => [x.id, x.id === 'auto' ? t('kanban.run.any') : `${x.name}${x.online ? '' : ` (${t('kanban.run.offline')})`}`])).entries()]
  const folders = all.filter((x) => x.id === value.machine)
  const at = folders.find((x) => x.w.id === value.workspace)
  const own = machines.find((m) => m.id === value.machine)
  const info = harnessInfo(machines, value.machine, value.harness)
  const installed = (h: string) => !own?.harnesses?.length || own.harnesses.some((x) => x.id === h)
  /** A choice that is not offered right now stays as it was made. */
  const keep = <T extends readonly (readonly [string, string])[]>(list: T, v: string, text = v) => (v && !list.some(([x]) => x === v) ? [...list, [v, text] as const] : list)

  const change = (next: Partial<Target>) => {
    if (next.machine === '') return onChange(NO_TARGET)
    const to = fitTarget(machines, { ...value, ...next })
    // Another workspace starts from what was set for it.
    const d = to.workspace !== value.workspace || to.machine !== value.machine ? places(machines).find((x) => x.id === to.machine && x.w.id === to.workspace)?.w.defaults : undefined
    onChange(d?.harness ? fitTarget(machines, { ...to, ...d }) : to)
  }
  const harnesses = keep((at?.w.harness ?? []).map((h) => [h, own?.off?.includes(h) ? `${harnessName(h)} (${t('kanban.limits.isOff')})` : installed(h) ? harnessName(h) : `${harnessName(h)} (${t('kanban.run.notInstalled')})`] as const), value.harness, harnessName(value.harness))
  const byDefault = ['', t('kanban.run.byDefault')] as const

  return (
    <div className="runwith">
      <Picker label={t('kanban.run.computer')} value={value.machine} onChange={(machine) => change({ machine })}
        options={keep(optional ? [['', t('kanban.target.none')] as const, ...computers] : computers, value.machine)} />
      {value.machine && (
        <>
          <Picker label={t('kanban.run.folder')} value={value.workspace} onChange={(workspace) => change({ workspace })}
            options={keep(folders.map((x) => [x.w.id, x.w.id] as const), value.workspace)} />
          <Picker label={t('kanban.run.harness')} value={value.harness} onChange={(harness) => change({ harness })} options={harnesses} mark={(h) => <HarnessDot id={h} />} />
          {info?.models.length || info?.efforts.length || value.harness !== 'dsh' ? (
            info ? (
              <Picker label={t('kanban.run.model')} custom value={value.model} onChange={(model) => onChange({ ...value, model })}
                options={keep([byDefault, ...info.models.map((m) => [m.id, m.label ? `${m.label} · ${m.id}` : m.id] as const)], value.model)} />
            ) : <TextField label={t('kanban.run.model')} value={value.model} onChange={(model) => onChange({ ...value, model })} maxLength={60} autoComplete="off" />
          ) : null}
          {!!info?.efforts.length && (
            <Picker label={t('kanban.run.effort')} value={value.effort} onChange={(effort) => onChange({ ...value, effort })}
              options={[byDefault, ...info.efforts.map((e) => [e, e] as const)]} />
          )}
        </>
      )}
      {at && <p className="m wide">{tx(`kanban.run.permission.${at.w.permission}`, at.w.permission)}{!info && ` ${t('kanban.run.old')}`}</p>}
    </div>
  )
}
