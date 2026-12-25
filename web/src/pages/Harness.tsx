import { useState } from 'react'
import { reason } from '../api'
import type { PageProps } from '../App'
import { age } from '../format'
import { t, tx } from '../i18n'
import { useLive } from '../live'
import type { KanbanComputers } from '../types'
import { Button } from '../ui/button'
import { Card, Empty, Load, PageHeader, Status } from '../ui/kit'
import { Copy } from '../parts/Copy'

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

/** What each computer offers to run, and how its runs went. Read only: the computer decides. */
export default function Harness({ go }: PageProps) {
  const q = useLive<KanbanComputers>('/api/m/kanban/harness')
  const [now] = useState(Date.now)
  const ago = (at: number) => age(at, Math.max(now, at * 1000))
  return (
    <>
      <PageHeader title={t('nav.harness')} lead={t('kanban.machines.lead')}>
        <Button type="button" className="btn" onClick={() => go('/tools/computers')}>{t('kanban.machines.add')}</Button>
      </PageHeader>
      <Load q={q}>
        {({ machines }) => (machines.length ? machines.map((m) => (
          <Card
            key={m.id} className="harness" title={m.name} actions={<Status s={m.online ? 'ok' : 'unknown'} label={t(m.online ? 'kanban.machines.online' : 'kanban.machines.offline')} />}
            note={[m.version && t('kanban.machines.version', { version: m.version }), m.parallel && t('kanban.machines.parallel', { count: m.parallel }), !m.online && m.seen_at && t('kanban.machines.seen', { age: ago(m.seen_at) })].filter(Boolean).join(' · ')}
          >
            {m.workspaces.length ? (
              <>
                <h3>{t('kanban.machines.folders')}</h3>
                <ul className="list">
                  {m.workspaces.map((w) => (
                    <li key={w.id}>
                      <div>
                        <p>{`${w.id} · ${w.harness.join(', ')}`}</p>
                        <p className="m">{tx(`kanban.run.permission.${w.permission}`, w.permission)}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            ) : <Setup />}
            {!!m.stats.length && (
              <>
                <h3>{t('kanban.machines.lately')}</h3>
                <ul className="list">
                  {m.stats.map((s) => (
                    <li key={s.harness}>
                      <div>
                        <p>{s.harness}</p>
                        <p className="m">{t('kanban.machines.counts', s)}</p>
                        {s.last_failure && <p className="m">{t('kanban.machines.failure', { why: tx(`kanban.run.code.${s.last_failure.code}`, reason(s.last_failure.code, s.last_failure.code)), age: ago(s.last_failure.at) })}</p>}
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Card>
        )) : <Card><Empty>{t('kanban.machines.none')}</Empty></Card>)}
      </Load>
    </>
  )
}
