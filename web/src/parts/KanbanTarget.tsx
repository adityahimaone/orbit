import { places, type Target } from '../delegate'
import { t, tx } from '../i18n'
import { useLive } from '../live'
import type { KanbanTargets } from '../types'
import { TextField } from '../ui/form'
import { Picker } from '../ui/picker'

/** Where a card is run: folder, harness and model. Kept on the card, so that a move can start it. */
export function KanbanTarget({ value, onChange }: { value: Target; onChange: (v: Target) => void }) {
  const q = useLive<KanbanTargets>('/api/m/kanban/targets')
  const all = places(q.data?.machines ?? [])
  const key = value.machine && value.workspace ? `${value.machine}/${value.workspace}` : ''
  const at = all.find((x) => x.key === key)
  if (!all.length && !key) return null
  const options = [['', t('kanban.target.none')] as const, ...all.map((x) => [x.key, `${x.name ?? t('kanban.run.any')} · ${x.w.id}${x.online ? '' : ` (${t('kanban.run.offline')})`}`] as const)]
  // A folder that is not offered right now stays as it was chosen.
  if (key && !at) options.push([key, `${value.machine} · ${value.workspace}`])
  const harnesses = at?.w.harness ?? (value.harness ? [value.harness] : [])
  const pick = (next: string) => {
    const to = all.find((x) => x.key === next)
    if (!to) return onChange({ machine: '', workspace: '', harness: '', model: '' })
    onChange({ machine: to.id, workspace: to.w.id, harness: to.w.harness.includes(value.harness) ? value.harness : to.w.harness[0], model: value.model })
  }
  return (
    <>
      <Picker label={t('kanban.run.where')} value={key} options={options} onChange={pick} />
      {key && (
        <div className="formgrid">
          <Picker label={t('kanban.run.harness')} value={value.harness} options={harnesses.map((h) => [h, h] as const)} onChange={(harness) => onChange({ ...value, harness })} />
          {value.harness !== 'dsh' && <TextField label={t('kanban.run.model')} value={value.model} onChange={(model) => onChange({ ...value, model })} maxLength={60} autoComplete="off" />}
        </div>
      )}
      {at && <p className="m">{tx(`kanban.run.permission.${at.w.permission}`, at.w.permission)}</p>}
    </>
  )
}
