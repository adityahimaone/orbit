import { useMemo, useState } from 'react'
import type { PageProps } from '../App'
import { age, number } from '../format'
import { t, tx } from '../i18n'
import { useLive } from '../live'
import { HerdrSessions } from '../parts/Herdr'
import { Questions } from '../parts/KanbanQuestion'
import { endStep, flow, runName, runParts, runState } from '../parts/summaries'
import type { KanbanListedRun, KanbanOverview } from '../types'
import { reason } from '../api'
import { Button } from '../ui/button'
import { Card, Empty, Load, PageHeader } from '../ui/kit'
import { Flow, Segments, useSize } from '../ui/plot'

/** How the runs ended. Where there is room, also the way there: board, computer, harness, result. */
function RunsFlow({ runs }: { runs: KanbanListedRun[] }) {
  const [box, { w }] = useSize<HTMLDivElement>()
  const count = (...of: string[]) => runs.filter((r) => of.includes(runState(r.state))).length
  const parts = [
    ...runParts({ failed: count('failed'), active: count('running'), done: count('done'), stopped: count('stopped') }),
  ]
  parts.splice(1, 0, { id: 'waiting', name: t(runName.waiting), value: count('waiting'), color: 'var(--wrn)', mark: 'warn' })
  // Four steps need this much width for names of a useful length.
  const wide = w >= 640
  const data = useMemo(() => flow(runs.map((r) => {
    const to = runState(r.state)
    const steps = [{ id: r.machine || r.machine_name, name: r.machine_name || r.machine }, { id: r.harness, name: r.harness }, endStep(to)]
    return wide ? [{ id: r.board_id || r.board, name: r.board }, ...steps] : steps
  }), 6), [runs, wide])
  const label = t('kanban.all.flowAria', { count: runs.length })
  return (
    <Card title={t('kanban.all.flow')} note={t('kanban.all.flowNote', { count: runs.length })}>
      <div className="pageviz">
        <Segments parts={parts} label={label} />
        <div ref={box}>{w >= 420 && <Flow data={data} height={260} label={label} />}</div>
      </div>
    </Card>
  )
}

function Group({ title, runs, now, go, answer }: { title: string; runs: KanbanListedRun[]; now: number; go: PageProps['go']; answer: (card: string) => void }) {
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
            {r.question && r.status === 'waiting_input' && <Button type="button" className="primary small" onClick={() => answer(r.card_id)}>{t('kanban.face.answer')}</Button>}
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
  const [asked, setAsked] = useState<string | null>(null)
  return (
    <>
      <PageHeader title={t('nav.runs')} lead={t('kanban.all.lead')} />
      <HerdrSessions />
      <Load q={q}>
        {({ waiting, active, recent }) => {
          const all = [...waiting, ...active, ...recent]
          return all.length
            ? <><RunsFlow runs={all} /><Group title={t('kanban.all.waiting')} runs={waiting} now={now} go={go} answer={setAsked} /><Group title={t('kanban.all.active')} runs={active} now={now} go={go} answer={setAsked} /><Group title={t('kanban.all.recent')} runs={recent} now={now} go={go} answer={setAsked} /></>
            : <Card><Empty>{t('kanban.all.none')}</Empty></Card>
        }}
      </Load>
      <Questions quiet={false} wanted={asked} onClose={() => setAsked(null)} open={(x) => go(`/kanban?b=${x.board_id}&c=${x.card_id}`)} />
    </>
  )
}
