import { useState } from 'react'
import { act } from '../actions'
import { api } from '../api'
import { t } from '../i18n'
import { useLive } from '../live'
import type { KanbanBranches, KanbanTargets } from '../types'
import { Button } from '../ui/button'
import { Icon } from '../ui/icons'
import { type Choice, Picker } from '../ui/picker'

/** The branch a card's work starts from, listed by the computer itself, with a fetch from origin. */
export function BranchPicker({ machine, workspace, value, onChange }: { machine: string; workspace: string; value: string; onChange: (v: string) => void }) {
  const targets = useLive<KanbanTargets>('/api/m/kanban/targets').data?.machines ?? []
  const has = (m: KanbanTargets['machines'][number]) => m.online && m.workspaces.some((w) => w.id === workspace && w.git)
  // "Any computer" shows the list of the first one that is there.
  const from = machine === 'auto' ? targets.find(has) : targets.find((m) => m.id === machine && has(m))
  if (!from) return value ? <p className="m">{t('kanban.base.from', { branch: value })}</p> : null
  return <List key={`${from.id}/${workspace}`} at={`/api/m/kanban/workspaces/${from.id}/${workspace}`} value={value} onChange={onChange} />
}

function List({ at, value, onChange }: { at: string; value: string; onChange: (v: string) => void }) {
  const q = useLive<KanbanBranches>(`${at}/branches`)
  const [fresh, setFresh] = useState<KanbanBranches | null>(null)
  const [busy, setBusy] = useState(false)
  const data = fresh ?? q.data
  const list = data?.branches ?? []
  const options: Choice[] = [
    ['', data?.current ? t('kanban.base.current', { branch: data.current }) : t('kanban.base.checkedOut')],
    ...list.map((b): Choice => [b.name, b.name, { note: b.local ? b.date : `${b.date} · origin` }]),
    ...(value && !list.some((b) => b.name === value) ? [[value, value] as const] : []),
  ]
  const fetch = async () => {
    setBusy(true)
    await act(async () => { setFresh(await api<KanbanBranches>(`${at}/fetch`, 'POST')) }, t('kanban.base.fetched'))
    setBusy(false)
  }
  return (
    <div className="runwith">
      <Picker label={t('kanban.base.label')} custom value={value} onChange={onChange} options={options} />
      <div className="row end"><Button type="button" className="btn small" disabled={busy} onClick={fetch}><Icon name="sync" size={14} />{t('kanban.base.fetch')}</Button></div>
    </div>
  )
}
