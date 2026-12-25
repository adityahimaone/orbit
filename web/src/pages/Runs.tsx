import { useState } from 'react'
import type { PageProps } from '../App'
import { age } from '../format'
import { t, tx } from '../i18n'
import { useLive } from '../live'
import type { KanbanListedRun, KanbanOverview } from '../types'
import { reason } from '../api'
import { Button } from '../ui/button'
import { Card, Empty, Load, PageHeader } from '../ui/kit'

function Group({ title, runs, now, go }: { title: string; runs: KanbanListedRun[]; now: number; go: PageProps['go'] }) {
  if (!runs.length) return null
  return (
    <Card title={title}>
      <ul className="list">
        {runs.map((r) => (
          <li key={r.id}>
            <div>
              <p>{`${r.emoji} ${r.title}`.trim()}</p>
              <p className="m">
                {r.status === 'review' && r.state === 'done' ? t('kanban.all.review') : tx(`kanban.run.state.${r.state}`, r.state)}
                {r.code && r.code !== r.state && ` · ${tx(`kanban.run.code.${r.code}`, reason(r.code, r.code))}`}
                {` · ${r.board} · ${r.machine_name} · ${r.workspace} · ${r.harness} · ${age(r.created_at, Math.max(now, r.created_at * 1000))}`}
              </p>
              {r.question && r.status === 'waiting_input' && <p className="cardtext">{t('kanban.all.question', { question: r.question })}</p>}
            </div>
            <Button type="button" className="btn small" onClick={() => go(`/kanban?b=${r.board_id}&c=${r.card_id}`)}>{t('kanban.all.open')}</Button>
          </li>
        ))}
      </ul>
    </Card>
  )
}

/** Every run across the boards. Answering and reviewing happen on the card. */
export default function Runs({ go }: PageProps) {
  const q = useLive<KanbanOverview>('/api/m/kanban/runs')
  const [now] = useState(Date.now)
  return (
    <>
      <PageHeader title={t('nav.runs')} lead={t('kanban.all.lead')} />
      <Load q={q}>
        {({ waiting, active, recent }) => (waiting.length + active.length + recent.length
          ? <><Group title={t('kanban.all.waiting')} runs={waiting} now={now} go={go} /><Group title={t('kanban.all.active')} runs={active} now={now} go={go} /><Group title={t('kanban.all.recent')} runs={recent} now={now} go={go} /></>
          : <Card><Empty>{t('kanban.all.none')}</Empty></Card>)}
      </Load>
    </>
  )
}
