import { foreign, type Habits, harnessInfo, places, retarget, type Target } from '../delegate'
import { harnessName } from '../harness'
import { t, tx } from '../i18n'
import { useLive } from '../live'
import { familyOf, type Model } from '../models'
import type { KanbanTargets } from '../types'
import { Option } from '../ui/checkbox'
import { TextField } from '../ui/form'
import { type Choice, Picker } from '../ui/picker'
import { HarnessDot } from './HarnessTag'

const LAST = 'orbit.run.target'
const HABITS = 'orbit.run.habits'
const kept = <T,>(key: string, none: T): T => { try { return { ...none, ...JSON.parse(localStorage.getItem(key) ?? '{}') } } catch { return none } }

/** What was chosen last time, to start from. */
export const lastTarget = (): Target => kept(LAST, { machine: '', workspace: '', harness: '', model: '', effort: '' })
const remember = (v: Target) => v.harness && localStorage.setItem(HABITS, JSON.stringify({ ...kept<Habits>(HABITS, {}), [v.harness]: { model: v.model, effort: v.effort } }))
export const keepTarget = (v: Target) => { localStorage.setItem(LAST, JSON.stringify(v)); remember(v) }

/** The models of a harness as choices: the name, with the id under it, under the family they belong to. */
export function modelChoices(harness: string, models: Model[]): Choice[] {
  const families = new Set(models.map((m) => familyOf(harness, m)))
  const grouped = models.length > 7 && families.size > 1
  return [['', t('kanban.run.byDefault')], ...models.map((m): Choice => {
    const family = familyOf(harness, m)
    // The short names of Claude move along with each new version.
    const note = harness === 'claude' && !family ? t('kanban.run.newest', { id: m.id }) : m.label && m.label !== m.id ? m.id : undefined
    return [m.id, m.label || m.id, { note, group: grouped ? family : '' }]
  })]
}

export type Work = { engine: string; branch: string; fallback: string }

const folder = (machines: KanbanTargets['machines'], at: Target) => machines.find((m) => m.id === at.machine)?.workspaces.find((w) => w.id === at.workspace)

/** Only what the chosen place takes: Herdr is for Claude Code on a computer that has it. */
export const fitOptions = (machines: KanbanTargets['machines'], at: Target, v: Work): Work => ({
  engine: at.harness === 'claude' && folder(machines, at)?.herdr ? v.engine : '',
  branch: v.branch.trim(),
  fallback: v.fallback.split(':')[0] === at.harness ? '' : v.fallback,
})

/** How the work is done there: in Herdr or not, on which branch it lands, and what takes over. */
export function WorkOptions({ at, value, onChange }: { at: Target; value: Work; onChange: (v: Partial<Work>) => void }) {
  const machines = useLive<KanbanTargets>('/api/m/kanban/targets').data?.machines ?? []
  const w = folder(machines, at)
  const others = (w?.harness ?? []).filter((h) => h !== at.harness)
  return (
    <div className="runwith">
      {at.harness === 'claude' && w?.herdr && (
        <div className="wide"><Option label={t('kanban.work.herdr')} checked={value.engine === 'herdr'} onChange={(on) => onChange({ engine: on ? 'herdr' : '' })} /><p className="m">{t('kanban.work.herdrNote')}</p></div>
      )}
      <div className="wide"><TextField label={t('kanban.work.branch')} placeholder={t('kanban.work.branchHint')} value={value.branch} onChange={(branch) => onChange({ branch })} maxLength={200} autoComplete="off" /></div>
      {!!others.length && <Picker label={t('kanban.work.fallback')} value={value.fallback.split(':')[0]} onChange={(fallback) => onChange({ fallback })} options={[['', t('kanban.work.noFallback')], ...others.map((h): Choice => [h, harnessName(h)])]} />}
    </div>
  )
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

  const computers = [...new Map(all.map((x) => [x.id, x])).values()].map((x): Choice => [x.id, x.id === 'auto' ? t('kanban.run.any') : x.name ?? x.id, x.id === 'auto' ? undefined : { note: t(x.online ? 'kanban.run.online' : 'kanban.run.offline') }])
  const folders = all.filter((x) => x.id === value.machine)
  const at = folders.find((x) => x.w.id === value.workspace)
  const own = machines.find((m) => m.id === value.machine)
  const info = harnessInfo(machines, value.machine, value.harness)
  const installed = (h: string) => !own?.harnesses?.length || own.harnesses.some((x) => x.id === h)
  const wrong = foreign(machines, value)
  /** A choice that is not offered right now stays as it was made. */
  const keep = (list: Choice[], v: string, text = v): Choice[] => (v && !list.some(([x]) => x === v) ? [...list, [v, text]] : list)
  const change = (next: Partial<Target>) => onChange(retarget(machines, value, next, kept<Habits>(HABITS, {})))
  const tune = (next: Partial<Target>) => { const to = { ...value, ...next }; remember(to); onChange(to) }

  const harnesses = keep((at?.w.harness ?? []).map((h): Choice => {
    const note = own?.off?.includes(h) ? t('kanban.limits.isOff') : !installed(h) ? t('kanban.run.notInstalled') : ''
    return [h, harnessName(h), note ? { note } : undefined]
  }), value.harness, harnessName(value.harness))

  return (
    <div className="runwith">
      <Picker label={t('kanban.run.computer')} value={value.machine} onChange={(machine) => change({ machine })}
        options={keep(optional ? [['', t('kanban.target.none')], ...computers] : computers, value.machine)} />
      {value.machine && (
        <>
          <Picker label={t('kanban.run.folder')} value={value.workspace} onChange={(workspace) => change({ workspace })}
            options={keep(folders.map((x): Choice => [x.w.id, x.w.id]), value.workspace)} />
          <Picker label={t('kanban.run.harness')} value={value.harness} onChange={(harness) => change({ harness })} options={harnesses} mark={(h) => <HarnessDot id={h} />} />
          {info || value.harness !== 'dsh' ? (
            info ? (
              // Another harness has another list, so the field starts anew with it.
              <Picker key={value.harness} label={t('kanban.run.model')} custom value={value.model} onChange={(model) => tune({ model })}
                options={keep(modelChoices(value.harness, info.models), value.model)} error={wrong && t('kanban.run.foreign', { other: harnessName(wrong), harness: harnessName(value.harness) })} />
            ) : <TextField label={t('kanban.run.model')} value={value.model} onChange={(model) => tune({ model })} maxLength={60} autoComplete="off" />
          ) : null}
          {!!info?.efforts.length && (
            <Picker label={t('kanban.run.effort')} value={value.effort} onChange={(effort) => tune({ effort })}
              options={[['', t('kanban.run.byDefault')], ...info.efforts.map((e): Choice => [e, tx(`kanban.effort.${e}`, e)])]} />
          )}
        </>
      )}
      {at && <p className="m wide">{!at.online && value.machine !== 'auto' && `${t('kanban.run.later')} `}{tx(`kanban.run.permission.${at.w.permission}`, at.w.permission)}{!info && ` ${t('kanban.run.old')}`}</p>}
    </div>
  )
}
