import { useState } from 'react'
import { send } from '../actions'
import { t } from '../i18n'
import { mergeQueue } from '../kanban'
import { useLive } from '../live'
import type { KanbanTargets, KanbanView } from '../types'
import { Button } from '../ui/button'
import { Confirm } from '../ui/kit'

/** Merges the approved branches one after another, each checked, and stops at the first that fails.
 *  It runs while this page is open. */
export function MergeQueue({ cards, open }: { cards: KanbanView['cards']; open: (id: string) => void }) {
  const q = useLive<KanbanTargets>('/api/m/kanban/targets')
  const [asking, setAsking] = useState(false)
  const [at, setAt] = useState<string | null>(null)
  const [stopped, setStopped] = useState<{ id: string; title: string } | null>(null)
  const can = (c: KanbanView['cards'][number]) => !!q.data?.machines.find((m) => m.id === c.run?.machine)?.workspaces.find((w) => w.id === c.run?.workspace)?.merge
  const waiting = mergeQueue(cards).filter(can)
  const run = async () => {
    setStopped(null)
    for (const c of waiting) {
      setAt(c.title)
      if (!(await send(`/api/m/kanban/cards/${c.id}/merge`, 'POST', undefined, t('kanban.ship.mergeDone')))) { setStopped(c); break }
    }
    setAt(null)
  }
  if (!waiting.length && !at && !stopped) return null
  return (
    <div className="row mergequeue" role="status">
      <span className="m">{at ? t('kanban.queue.merging', { title: at }) : t('kanban.queue.waiting', { count: waiting.length })}</span>
      {!!waiting.length && <Button type="button" className="btn small" disabled={!!at} onClick={() => setAsking(true)}>{t('kanban.queue.run')}</Button>}
      {stopped && <Button type="button" className="btn small danger" onClick={() => open(stopped.id)}>{t('kanban.queue.stopped', { title: stopped.title })}</Button>}
      {asking && <Confirm title={t('kanban.queue.title')} text={t('kanban.queue.text', { count: waiting.length })} action={t('kanban.queue.run')} onClose={() => setAsking(false)} onYes={() => { setAsking(false); void run() }} />}
    </div>
  )
}
