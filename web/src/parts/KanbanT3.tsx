import { useState } from 'react'
import { send } from '../actions'
import { t } from '../i18n'
import { canMove } from '../kanban'
import { useLive } from '../live'
import type { KanbanDetail, T3 } from '../types'
import { Button } from '../ui/button'
import { Picker } from '../ui/picker'
import { T3Start } from './T3Forms'

/** Hands the task of a card to T3 Code on one of the owner's computers. The thread is followed on the T3 Code page. */
export default function KanbanT3({ card }: { card: KanbanDetail }) {
  const q = useLive<T3>('/api/m/t3/list')
  const ready = (q.data?.connections ?? []).filter((c) => c.enabled && c.can.start && c.projects.length)
  const [chosen, setChosen] = useState('')
  const [open, setOpen] = useState(false)
  const connection = ready.find((c) => c.id === chosen) ?? ready[0]
  if (!connection) return null
  const message = [card.prompt || card.title, card.acceptance && `Done when:\n${card.acceptance}`].filter(Boolean).join('\n\n')
  // The card says where its work went, and moves along when it is one that is moved by hand.
  const sent = async () => {
    await send(`/api/m/kanban/cards/${card.id}/comments`, 'POST', { body: t('kanban.t3.comment', { name: connection.name }) })
    if (card.mode === 'tracker' && card.status !== 'in_progress' && canMove(card.mode, card.status, 'in_progress')) await send(`/api/m/kanban/cards/${card.id}/move`, 'POST', { status: 'in_progress', before: null, version: card.version })
  }
  return (
    <div className="extras">
      {ready.length > 1 && <Picker label={t('kanban.run.computer')} value={connection.id} options={ready.map((c) => [c.id, c.name] as const)} onChange={setChosen} />}
      <p><Button type="button" className="btn small" onClick={() => setOpen(true)}>{t('kanban.t3.send')}</Button></p>
      {open && <T3Start connection={connection} initial={{ message, title: card.title.slice(0, 100) }} started={sent} onClose={() => setOpen(false)} />}
    </div>
  )
}
