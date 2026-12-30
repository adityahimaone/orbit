import { useState } from 'react'
import type { PageProps } from '../App'
import { number } from '../format'
import { harnessName } from '../harness'
import { t } from '../i18n'
import { useLive } from '../live'
import { HarnessDot } from '../parts/HarnessTag'
import { Questions } from '../parts/KanbanQuestion'
import type { KanbanNeed, KanbanNeeds } from '../types'
import { Button } from '../ui/button'
import { Card, Empty, Load, PageHeader } from '../ui/kit'

const kind = (n: KanbanNeed) => (n.status === 'in_progress' ? 'permission' : n.status === 'waiting_input' ? 'question' : 'review')

function Row({ need: n, open, answer }: { need: KanbanNeed; open: () => void; answer: () => void }) {
  const p = n.progress
  const k = kind(n)
  return (
    <li className={`need ${k}`}>
      <span className="needkind">{t(`kanban.inbox.${k}`)}</span>
      <div>
        <p><strong>{`${n.emoji} ${n.title}`.trim()}</strong></p>
        <p className="m needmeta">{n.harness && <><HarnessDot id={n.harness} />{harnessName(n.harness)} · </>}{[n.board, n.workspace, n.machine_name].filter(Boolean).join(' · ')}</p>
        {k === 'permission' && <p className="m">{t('kanban.face.asks', { tool: p.asks?.[0]?.tool ?? '' })}</p>}
        {k === 'question' && n.question && <p className="cardtext">{n.question}</p>}
        {k === 'review' && !!p.files && (
          <p className="kdiff mono">
            <span className="added">{`+${number(p.add ?? 0)}`}</span><span className="removed">{`−${number(p.del ?? 0)}`}</span><span className="m">{t('kanban.ship.files', { count: p.files })}</span>
            {!!p.failed && <span className="kstate bad">{t('kanban.face.checksFailed', { count: p.failed })}</span>}
            {!p.failed && !!p.passed && <span className="kstate ok">{t('kanban.face.checksPassed')}</span>}
          </p>
        )}
      </div>
      {k === 'question' && n.question ? <Button type="button" className="primary small" onClick={answer}>{t('kanban.face.answer')}</Button> : null}
      <Button type="button" className="btn small" data-need onClick={open}>{t(k === 'review' ? 'kanban.inbox.openReview' : 'kanban.all.open')}</Button>
    </li>
  )
}

/** Everything that waits for the owner, on every board. */
export default function Needs({ go }: PageProps) {
  const q = useLive<KanbanNeeds>('/api/m/kanban/needs')
  const [asked, setAsked] = useState<string | null>(null)
  const open = (n: { board_id: string; id: string }) => go(`/kanban?b=${n.board_id}&c=${n.id}`)
  return (
    <>
      <PageHeader title={t('nav.needs')} />
      <Load q={q}>{({ needs }) => (needs.length
        ? <Card title={t('kanban.inbox.count', { count: needs.length })}><ul className="list needs">{needs.map((n) => <Row key={n.id} need={n} open={() => open(n)} answer={() => setAsked(n.id)} />)}</ul></Card>
        : <Card title={t('nav.needs')}><Empty>{t('kanban.inbox.none')}</Empty></Card>)}</Load>
      <Questions quiet={false} wanted={asked} onClose={() => setAsked(null)} open={(x) => go(`/kanban?b=${x.board_id}&c=${x.card_id}`)} />
    </>
  )
}
