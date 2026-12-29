import { useState } from 'react'
import { send } from '../actions'
import { harnessInfo } from '../delegate'
import { harnessName } from '../harness'
import { age, number } from '../format'
import type { PageProps } from '../App'
import { t, tx } from '../i18n'
import { useLive } from '../live'
import type { KanbanWorkspaces } from '../types'
import { HarnessDot, HarnessTag } from '../parts/HarnessTag'
import { Button } from '../ui/button'
import { SearchBox } from '../ui/form'
import { AgentsFile } from '../parts/KanbanAgents'
import { Card, Empty, Load, PageHeader, Status } from '../ui/kit'
import { NavLink } from '../ui/link'
import { Picker } from '../ui/picker'
import { modelChoices } from '../parts/KanbanTarget'

type Machine = KanbanWorkspaces['machines'][number]
type Workspace = Machine['workspaces'][number]

/** What a new task in this workspace starts from. */
function Defaults({ machines, m, w }: { machines: Machine[]; m: Machine; w: Workspace }) {
  const saved = { harness: '', model: '', effort: '', ...w.defaults }
  const [value, setValue] = useState(saved)
  const info = harnessInfo(machines, m.id, value.harness)
  const byDefault = ['', t('kanban.run.byDefault')] as const
  const changed = value.harness !== saved.harness || value.model !== saved.model || value.effort !== saved.effort
  return (
    <form className="runwith" onSubmit={(e) => { e.preventDefault(); void send(`/api/m/kanban/workspaces/${m.id}/${w.id}`, 'PUT', value, t('common.saved')) }}>
      <Picker label={t('kanban.run.harness')} value={value.harness} mark={(h) => (h ? <HarnessDot id={h} /> : null)} onChange={(harness) => setValue({ harness, model: '', effort: '' })}
        options={[['', t('kanban.workspaces.first')] as const, ...w.harness.map((h) => [h, harnessName(h)] as const)]} />
      {!!info?.models.length && <Picker label={t('kanban.run.model')} custom value={value.model} onChange={(model) => setValue({ ...value, model })} options={modelChoices(value.harness, info.models)} />}
      {!!info?.efforts.length && <Picker label={t('kanban.run.effort')} value={value.effort} onChange={(effort) => setValue({ ...value, effort })} options={[byDefault, ...info.efforts.map((e) => [e, tx(`kanban.effort.${e}`, e)] as const)]} />}
      {changed && <div className="row end wide"><Button type="submit" className="btn small">{t('common.save')}</Button></div>}
    </form>
  )
}

/** Every folder that a harness may work in, on every computer. */
export default function Workspaces({ go }: PageProps) {
  const q = useLive<KanbanWorkspaces>('/api/m/kanban/workspaces')
  const [text, setText] = useState('')
  const [now] = useState(Date.now)
  const [editing, setEditing] = useState<{ machine: string; workspace: string } | null>(null)
  return (
    <>
      <PageHeader title={t('nav.workspaces')} lead={t('kanban.workspaces.lead')}><NavLink className="btn" to="/kanban/harness" go={go}>{t('kanban.workspaces.add')}</NavLink></PageHeader>
      <Load q={q}>
        {({ machines, recent }) => {
          const all = machines.flatMap((m) => m.workspaces.map((w) => ({ m, w })))
          if (!all.length) return <Card><Empty>{t('kanban.run.none')}</Empty></Card>
          const want = text.trim().toLowerCase()
          const shown = all.filter(({ m, w }) => !want || `${w.id} ${m.name} ${w.harness.join(' ')}`.toLowerCase().includes(want))
          return (
            <>
              <div className="row kfilters"><SearchBox label={t('kanban.workspaces.find')} placeholder={t('kanban.workspaces.find')} value={text} onChange={setText} /></div>
              {!shown.length && <Empty>{t('common.noMatch')}</Empty>}
              {editing && <AgentsFile {...editing} onClose={() => setEditing(null)} />}
              <div className="wsgrid">
                {shown.map(({ m, w }) => {
                  const used = recent.find((r) => r.machine === m.id && r.workspace === w.id)
                  return (
                    <Card key={`${m.id}/${w.id}`} title={w.id} note={<><Status s={m.online ? 'ok' : 'unknown'} label={`${m.name} · ${t(m.online ? 'kanban.machines.online' : 'kanban.machines.offline')}`} /></>}>
                      <div className="pad">
                        <p className="row">{w.harness.map((h) => <HarnessTag key={h} id={h} />)}</p>
                        <p className="m">{tx(`kanban.run.permission.${w.permission}`, w.permission)}</p>
                        <p className="m">{w.checks ? t('kanban.workspaces.checks', { count: w.checks }) : t('kanban.workspaces.noChecks')}</p>
                        <p className="m">{used ? t('kanban.workspaces.used', { count: used.runs, runs: number(used.runs), age: age(used.last, Math.max(now, used.last * 1000)) }) : t('kanban.workspaces.unused')}</p>
                        <Defaults key={JSON.stringify(w.defaults ?? null)} machines={machines} m={m} w={w} />
                        {w.local && <p className="m">{t('kanban.local.workspace')}</p>}
                        <p className="row">
                          {w.git && !w.local && <Button type="button" className="btn small" disabled={!m.online} onClick={() => setEditing({ machine: m.id, workspace: w.id })}>{t('kanban.agentsFile.edit')}</Button>}
                          <NavLink className="btn small" to={`/kanban/harness?computer=${m.id}`} go={go}>{t('kanban.machines.edit')}</NavLink>
                        </p>
                      </div>
                    </Card>
                  )
                })}
              </div>
            </>
          )
        }}
      </Load>
    </>
  )
}
