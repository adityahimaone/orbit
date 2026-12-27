import { lazy, Suspense } from 'react'
import { useState, type FormEvent } from 'react'
import { send } from '../actions'
import { age, date } from '../format'
import { t, t3Words, tx } from '../i18n'
import { canMove, type CardStatus, statuses } from '../kanban'
import { useLive } from '../live'
import type { KanbanDetail as Detail, KanbanView } from '../types'
import { Button } from '../ui/button'
import { TextArea, TextField } from '../ui/form'
import { Confirm, Load } from '../ui/kit'
import { Picker } from '../ui/picker'
import { SidePanel } from '../ui/sheet'
import { KanbanFiles } from './KanbanFiles'
import { CardForm } from './KanbanForms'
import { KanbanRun } from './KanbanRun'

type Cards = KanbanView['cards']
const KanbanT3 = lazy(async () => (await Promise.all([import('./KanbanT3'), t3Words()]))[0])
const at = '/api/m/kanban/cards'
const column = (s?: string) => tx(`kanban.status.${s}`, s ?? '')
const who = (actor: string) => (actor === 'owner' ? t('kanban.you') : actor === 'orbit' ? t('kanban.orbit') : actor === 'import' ? t('kanban.imported') : actor.replace(/^(agent|studio):/, ''))

const happened = ({ kind, data }: Detail['events'][number]) =>
  tx(`kanban.event.${kind}`, kind, { title: data.title, from: column(data.from), to: column(data.to), fields: data.fields?.map((f) => tx(`kanban.field.${f}`, f)).join(', ') })

function Body({ card: c, cards, open, move, readOnly }: { card: Detail; cards: Cards; open: (id: string) => void; move: (to: CardStatus) => void; readOnly: boolean }) {
  const [comment, setComment] = useState('')
  const [subtask, setSubtask] = useState('')
  const [busy, setBusy] = useState(false)
  const now = Date.now()
  const parent = cards.find((x) => x.id === c.parent_id)
  const children = cards.filter((x) => x.parent_id === c.id)
  const others = cards.filter((x) => x.id !== c.id && !c.needs.includes(x.id))
  /** Runs one write at a time, so a second press of Enter does not add the same thing twice. */
  const once = async (run: Promise<boolean>, then: () => void) => { setBusy(true); if (await run) then(); setBusy(false) }
  const say = (e: FormEvent) => { e.preventDefault(); if (!busy && comment.trim()) void once(send(`${at}/${c.id}/comments`, 'POST', { body: comment }, t('kanban.commented')), () => setComment('')) }
  const split = (e: FormEvent) => {
    e.preventDefault()
    if (!busy && subtask.trim()) void once(send(`/api/m/kanban/boards/${c.board_id}/cards`, 'POST', { title: subtask, status: 'todo', parent: c.id, mode: c.mode }, t('kanban.added')), () => setSubtask(''))
  }
  const item = (x: Cards[number]) => <div><Button type="button" className="textlink" onClick={() => open(x.id)}>{x.title}</Button><p className="m">{column(x.status)}</p></div>
  return (
    <div className="kdetail">
      {parent && <p className="m"><Button type="button" className="textlink" onClick={() => open(parent.id)}>{t('kanban.partOf', { title: parent.title })}</Button></p>}
      <Picker label={t('kanban.moveTo')} value={c.status} options={statuses.filter((s) => canMove(c.mode, c.status, s)).map((s) => [s, column(s)] as const)} onChange={(to) => { if (to !== c.status) move(to) }} />
      <p className="m">
        {[c.mode === 'managed' && t('kanban.modes.managed'), c.priority ? tx(`kanban.mark.p${c.priority}`, '') : '', c.due && t('kanban.dueOn', { date: date(c.due) }), ...c.labels].filter(Boolean).join(' · ')}
      </p>
      {c.prompt && <><h3>{t('kanban.prompt')}</h3><p className="cardtext">{c.prompt}</p></>}
      {c.acceptance && <><h3>{t('kanban.acceptance')}</h3><p className="cardtext">{c.acceptance}</p></>}

      <KanbanFiles card={c} readOnly={readOnly} />

      <KanbanRun card={c} readOnly={readOnly} />
      {!readOnly && c.status !== 'done' && <Suspense fallback={null}><KanbanT3 card={c} /></Suspense>}

      <h3>{t('kanban.needs')}</h3>
      {c.needs.length ? (
        <ul className="offers list">
          {c.needs.map((id) => cards.find((x) => x.id === id)).filter((x) => !!x).map((x) => (
            <li key={x.id}>{item(x)}<Button type="button" className="btn small danger" aria-label={`${t('kanban.remove')}: ${x.title}`} onClick={() => send(`${at}/${c.id}/needs/${x.id}`, 'DELETE')}>{t('kanban.remove')}</Button></li>
          ))}
        </ul>
      ) : <p className="m">{t('kanban.needsNone')}</p>}
      {!!others.length && (
        <Picker label={t('kanban.addNeed')} hideLabel value="" options={[['', t('kanban.addNeed')] as const, ...others.map((x) => [x.id, x.title] as const)]} onChange={(id) => { if (id) void send(`${at}/${c.id}/needs/${id}`, 'PUT') }} />
      )}

      <h3>{t('kanban.subtasks')}</h3>
      {!!children.length && <ul className="offers list">{children.map((x) => <li key={x.id}>{item(x)}</li>)}</ul>}
      {!readOnly && <form onSubmit={split}><TextField label={t('kanban.addSubtask')} value={subtask} onChange={setSubtask} maxLength={200} autoComplete="off" /></form>}

      <h3>{t('kanban.comments')}</h3>
      {!!c.comments.length && (
        <ol className="messages">{c.comments.map((m) => <li key={m.id}><span className="m">{who(m.author)} · {age(m.at, now)}</span><p>{m.body}</p></li>)}</ol>
      )}
      <form onSubmit={say}>
        <TextArea label={t('kanban.comment')} placeholder={t('kanban.commentHint')} value={comment} onChange={setComment} rows={3} />
        <div className="row end"><Button type="submit" className="btn" disabled={busy || !comment.trim()}>{t('kanban.send')}</Button></div>
      </form>

      <h3>{t('kanban.history')}</h3>
      <ul className="cardlog m">{c.events.map((e) => <li key={e.id}>{happened(e)}<span>{who(e.actor)} · {age(e.at, now)}</span></li>)}</ul>
    </div>
  )
}

/** Everything about one card. The picker at the top moves it, for keyboards and touch screens. */
export function KanbanDetail({ id, cards, open, move, readOnly, onClose }: { id: string; cards: Cards; open: (id: string) => void; move: (id: string, to: CardStatus) => void; readOnly: boolean; onClose: () => void }) {
  const q = useLive<Detail>(`${at}/${id}`)
  const [editing, setEditing] = useState(false)
  const [removing, setRemoving] = useState(false)
  const title = q.data?.title ?? cards.find((c) => c.id === id)?.title ?? t('nav.kanban')
  return (
    <SidePanel title={title} onClose={onClose}>
      <Load q={q}>
        {(c) => (
          <>
            <div className="row">
              <Button type="button" className="btn small" onClick={() => setEditing(true)}>{t('common.edit')}</Button>
              <Button type="button" className="btn small danger" onClick={() => setRemoving(true)}>{t('common.delete')}</Button>
            </div>
            <Body key={c.id} card={c} cards={cards} open={open} move={(to) => move(c.id, to)} readOnly={readOnly} />
            {editing && <CardForm board={c.board_id} card={c} onClose={() => setEditing(false)} />}
            {removing && (
              <Confirm
                title={t('kanban.deleteTitle')} text={t('kanban.deleteText', { title: c.title })} action={t('common.delete')} onClose={() => setRemoving(false)}
                onYes={async () => { if (await send(`${at}/${c.id}`, 'DELETE', undefined, t('kanban.deleted'))) onClose() }}
              />
            )}
          </>
        )}
      </Load>
    </SidePanel>
  )
}
