import { lazy, Suspense, useState } from 'react'
import { reason } from '../api'
import { age, number } from '../format'
import type { PageProps } from '../App'
import { linkWords, t, tx } from '../i18n'
import { useLive } from '../live'
import type { KanbanComputers } from '../types'
import { Brand } from '../ui/brand'
import { Card, Empty, Load, PageHeader, Skeleton, Status } from '../ui/kit'
import { NavLink } from '../ui/link'
import { type Row, Rows, Segments } from '../ui/plot'
import { Copy } from '../parts/Copy'
import { HarnessLimits } from '../parts/HarnessLimits'
import { machineStats, runParts } from '../parts/summaries'
import Unlinked from '../parts/Unlinked'

const LinkEditor = lazy(async () => (await Promise.all([import('../parts/LinkEditor'), linkWords()]))[0])

/** A starting point for link.json, the same as in docs/DEPLOY.md, Runs. */
const FILE = 'link.json'
const EXAMPLE = `{
  "servers": [],
  "runs": {
    "parallel": 2,
    "minutes": 60,
    "workspaces": [
      { "id": "orbit", "path": "/Users/you/code/orbit", "harness": ["claude", "dsh"], "permission": "accept-edits" }
    ]
  }
}`

/** How to offer a folder. It is done on the computer, so this only shows what to write. */
function Setup() {
  return (
    <div className="setup">
      <p>{t('kanban.machines.nothing')}</p>
      <ul className="m">
        <li>{t('kanban.machines.file')}</li>
        <li>{t('kanban.machines.keep')}</li>
        <li>{t('kanban.machines.values')}</li>
        <li>{t('kanban.machines.then')}</li>
      </ul>
      <Copy label={FILE} text={EXAMPLE} />
    </div>
  )
}

/** How the runs of all computers ended, then the same for each computer. */
function MachineStatsChart({ machines }: { machines: KanbanComputers['machines'] }) {
  const some = machines
    .map((m) => ({ m, s: machineStats(m) }))
    .map(({ m, s }) => ({ m, s, total: s.done + s.active + s.failed + s.stopped }))
    .filter((r) => r.total > 0)
    .sort((a, b) => b.total - a.total)
  if (!some.length) return null
  const sum = (k: 'done' | 'active' | 'failed' | 'stopped') => some.reduce((n, r) => n + r.s[k], 0)
  const label = t('kanban.machines.compareAria', { count: some.length })
  return (
    <Card title={t('kanban.machines.compare')} note={t('kanban.machines.compareNote', { count: some.length })}>
      <div className="pageviz">
        <Segments parts={runParts({ done: sum('done'), active: sum('active'), failed: sum('failed'), stopped: sum('stopped') })} label={label} />
        {some.length > 1 && <Rows rows={some.map(({ m, s, total }): Row => ({ id: m.id, name: m.name, text: number(total), parts: runParts(s) }))} label={label} mode="flow" />}
      </div>
    </Card>
  )
}

/** What each computer offers to run, and how its runs went. `?computer=` opens its link.json. */
export default function Harness({ go, url }: PageProps) {
  const q = useLive<KanbanComputers>('/api/m/kanban/harness')
  const [now] = useState(Date.now)
  const ago = (at: number) => age(at, Math.max(now, at * 1000))
  const id = new URLSearchParams(url.split('?')[1]).get('computer')
  if (id) {
    return (
      <Load q={q}>
        {({ machines }) => {
          const m = machines.find((x) => x.id === id)
          return (
            <>
              <PageHeader title={m ? t('kanban.machines.editTitle', { name: m.name }) : t('nav.harness')} lead={t(m ? 'kanban.machines.editLead' : 'kanban.machines.gone')}><NavLink className="btn" to="/kanban/harness" go={go}>{t('kanban.machines.back')}</NavLink></PageHeader>
              {m && <Suspense fallback={<Skeleton rows={6} />}><LinkEditor key={m.id} computer={m} /></Suspense>}
            </>
          )
        }}
      </Load>
    )
  }
  return (
    <>
      <PageHeader title={t('nav.harness')} lead={t('kanban.machines.lead')} />
      <Load q={q}>
        {({ machines }) => (
          <>
            <MachineStatsChart machines={machines} />
            {machines.length ? machines.map((m) => (
          <Card
            key={m.id} className="harness" title={m.name} actions={<div className="row"><Status s={m.online ? 'ok' : 'unknown'} label={t(m.online ? 'kanban.machines.online' : 'kanban.machines.offline')} /><NavLink className="btn small" to={`/kanban/harness?computer=${m.id}`} go={go} aria-label={`${t('kanban.machines.edit')}: ${m.name}`}>{t('kanban.machines.edit')}</NavLink></div>}
            note={[m.version && t('kanban.machines.version', { version: m.version }), m.parallel && t('kanban.machines.parallel', { count: m.parallel }), !m.online && m.seen_at && t('kanban.machines.seen', { age: ago(m.seen_at) })].filter(Boolean).join(' · ')}
          >
            {m.workspaces.length ? (
              <>
                <h3>{t('kanban.machines.folders')}</h3>
                <ul className="list">
                  {m.workspaces.map((w) => (
                    <li key={w.id}>
                      <div>
                        <p>{`${w.id} · `}{w.harness.map((h) => <span key={h} className="harnessname"><Brand name={h} mark />{h}</span>)}</p>
                        <p className="m">{tx(`kanban.run.permission.${w.permission}`, w.permission)}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            ) : <Setup />}
            <HarnessLimits m={m} />
            {!!m.stats.length && (
              <>
                <h3>{t('kanban.machines.lately')}</h3>
                <ul className="list">
                  {m.stats.map((s) => (
                    <li key={s.harness}>
                      <div>
                        <p><Brand name={s.harness} mark />{s.harness}</p>
                        <p className="m">{t('kanban.machines.counts', s)}</p>
                        {s.last_failure && <p className="m">{t('kanban.machines.failure', { why: tx(`kanban.run.code.${s.last_failure.code}`, reason(s.last_failure.code, s.last_failure.code)), age: ago(s.last_failure.at) })}</p>}
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Card>
            )) : <Card><Empty>{t('kanban.machines.none')}</Empty></Card>}
            <Unlinked machines={machines} />
          </>
        )}
      </Load>
    </>
  )
}
