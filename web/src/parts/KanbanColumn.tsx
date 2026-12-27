import { useState, type DragEvent, type FormEvent } from 'react'
import { send } from '../actions'
import { date, today } from '../format'
import { t, tx } from '../i18n'
import { type CardStatus, startable } from '../kanban'
import type { KanbanView } from '../types'
import { Button } from '../ui/button'
import { TextField } from '../ui/form'
import { Icon } from '../ui/icons'
import { HarnessTag } from './HarnessTag'

export type Card = KanbanView['cards'][number]
const PAGE = 50
const FOLDED = 'orbit.kanban.folded'

function Face({ card: c, all, open }: { card: Card; all: Map<string, Card>; open: () => void }) {
  const children = [...all.values()].filter((x) => x.parent_id === c.id)
  const waits = c.needs.filter((id) => all.get(id)?.status !== 'done').length
  const notes = [
    c.waiting && t('kanban.run.waitingFor'),
    waits && t('kanban.needCount', { count: waits }),
    children.length && t('kanban.subtaskCount', { done: children.filter((x) => x.status === 'done').length, total: children.length }),
    c.comments && t('kanban.commentCount', { count: c.comments }),
  ].filter(Boolean)
  const late = c.status !== 'done' && !!c.due && c.due <= today()
  return (
    <>
      <Button type="button" className="textlink" onClick={open}>{c.title}</Button>
      {c.mode === 'managed' && !!c.harness && (
        <p className="cardrun">
          {c.status === 'in_progress' && !c.waiting && <i className="working" aria-hidden="true" />}
          <HarnessTag id={c.harness} />
          <span className="m">{[c.workspace, c.model, c.effort].filter(Boolean).join(' · ')}</span>
        </p>
      )}
      {(!!c.priority || c.due) && <p className="m">{!!c.priority && <span className={`prio p${c.priority}`}>{tx(`kanban.mark.p${c.priority}`, '')}</span>}{c.due && <span className={late ? 'warnink' : undefined}>{t('kanban.dueOn', { date: date(c.due) })}</span>}</p>}
      {!!c.labels.length && <p className="cardlabels">{c.labels.map((l) => <span key={l}>{l}</span>)}</p>}
      {!!notes.length && <p className="m">{notes.join(' · ')}</p>}
    </>
  )
}

function QuickAdd({ board, status, onClose }: { board: string; status: CardStatus; onClose: () => void }) {
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy || !title.trim()) return
    setBusy(true)
    // The field stays, so several cards can be typed one after another.
    if (await send(`/api/m/kanban/boards/${board}/cards`, 'POST', { title, status }, t('kanban.added'))) setTitle('')
    setBusy(false)
  }
  return (
    <form onSubmit={submit} onKeyDown={(e) => { if (e.key === 'Escape') onClose() }}>
      <TextField label={t('kanban.quick')} value={title} onChange={setTitle} maxLength={200} autoComplete="off" autoFocus />
    </form>
  )
}

type Props = {
  board: string; status: CardStatus; cards: Card[]; all: Map<string, Card>; readOnly: boolean
  /** The card being dragged, and whether it may be dropped here. */
  dragged: string | null; accepts: boolean
  onDrag: (id: string | null) => void; onDrop: (before: string | null) => void; open: (id: string) => void
}

export function KanbanColumn({ board, status, cards, all, readOnly, dragged, accepts, onDrag, onDrop, open }: Props) {
  const [adding, setAdding] = useState(false)
  const [shown, setShown] = useState(PAGE)
  const [folded, setFolded] = useState(() => (localStorage.getItem(FOLDED) ?? '').split(' ').includes(status))
  const fold = () => {
    const rest = (localStorage.getItem(FOLDED) ?? '').split(' ').filter((s) => s && s !== status)
    localStorage.setItem(FOLDED, (folded ? rest : [...rest, status]).join(' '))
    setFolded(!folded)
  }
  /** Where the dragged card would land: in front of a card, or null for the end. */
  const [spot, setSpot] = useState<string | null | undefined>(undefined)
  const name = t(`kanban.status.${status}`)
  const target = accepts ? spot : undefined
  const over = (e: DragEvent, before: string | null) => {
    if (!accepts) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'move'
    setSpot(before)
  }
  const half = (e: DragEvent, i: number) => {
    const box = e.currentTarget.getBoundingClientRect()
    return e.clientY < box.top + box.height / 2 ? cards[i].id : cards[i + 1]?.id ?? null
  }
  return (
    <section
      data-status={status}
      className={`kcol${folded ? ' folded' : cards.length || adding ? '' : ' slim'}${dragged && !accepts ? ' no' : ''}${target !== undefined ? ' over' : ''}`} aria-label={name}
      onDragOver={(e) => over(e, null)}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as globalThis.Node | null)) setSpot(undefined) }}
      onDrop={(e) => { if (!accepts) return; e.preventDefault(); setSpot(undefined); onDrop(spot ?? null) }}
    >
      <header>
        <Button type="button" className="icon fold" aria-expanded={!folded} aria-label={t(folded ? 'kanban.unfold' : 'kanban.fold', { column: name })} onClick={fold}><Icon name={folded ? 'right' : 'left'} size={14} /></Button>
        <h2>{name}</h2><span className="chip">{cards.length}</span>
        {!folded && !readOnly && startable.includes(status) && <Button type="button" className="icon" aria-expanded={adding} aria-label={t('kanban.addTo', { column: name })} onClick={() => setAdding(!adding)}><Icon name={adding ? 'x' : 'plus'} size={16} /></Button>}
      </header>
      {!folded && !cards.length && !adding && <p className="m empty-column">{t('kanban.noCards')}</p>}
      {adding && !folded && <QuickAdd board={board} status={status} onClose={() => setAdding(false)} />}
      <ul hidden={folded}>
        {cards.slice(0, shown).map((c, i) => (
          <li
            key={c.id} draggable className={`${dragged === c.id ? 'held' : ''}${target === c.id ? ' before' : ''}`}
            onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', c.title); onDrag(c.id) }}
            onDragEnd={() => onDrag(null)}
            onDragOver={(e) => over(e, half(e, i))}
          >
            <Face card={c} all={all} open={() => open(c.id)} />
          </li>
        ))}
      </ul>
      {!folded && cards.length > shown && <Button type="button" className="btn small" onClick={() => setShown(shown + PAGE)}>{t('kanban.more', { count: Math.min(PAGE, cards.length - shown) })}</Button>}
    </section>
  )
}
