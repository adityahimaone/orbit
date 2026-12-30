import { Menu, MenuContent, MenuItem, MenuTrigger } from '@ui-sdk/react/menu'
import { lazy, Suspense, useState, type FormEvent } from 'react'
import { act, send, toast } from '../actions'
import { api } from '../api'
import { age, date, today } from '../format'
import { t, t3Words, tx } from '../i18n'
import { canMove, type CardStatus, statuses } from '../kanban'
import { useLive } from '../live'
import type { KanbanDetail as Detail, KanbanView } from '../types'
import { Button } from '../ui/button'
import { TextArea, TextField } from '../ui/form'
import { Icon } from '../ui/icons'
import { Confirm, Load, Segmented } from '../ui/kit'
import { Picker } from '../ui/picker'
import { SidePanel } from '../ui/sheet'
import { CardForm } from './KanbanComposer'
import { KanbanFiles } from './KanbanFiles'
import { KanbanRun } from './KanbanRun'

type Cards = KanbanView['cards']
const KanbanT3 = lazy(async () => (await Promise.all([import('./KanbanT3'), t3Words()]))[0])
const at = '/api/m/kanban/cards'
/** The panel takes the whole width of the page, for reading changes. */
const WIDE = 'orbit.kanban.wide'
const column = (s?: string) => tx(`kanban.status.${s}`, s ?? '')
const who = (actor: string) => (actor === 'owner' ? t('kanban.you') : actor === 'orbit' ? t('kanban.orbit') : actor === 'import' ? t('kanban.imported') : actor.replace(/^(agent|studio):/, ''))

const happened = ({ kind, data }: Detail['events'][number]) =>
  tx(`kanban.event.${kind}`, kind, { title: data.title, from: column(data.from), to: column(data.to), fields: data.fields?.map((f) => tx(`kanban.field.${f}`, f)).join(', ') })

const tabs = ['overview', 'history', 'changes', 'checks', 'artifacts', 'workspace', 'activity'] as const
type Tab = (typeof tabs)[number]
type BodyProps = { card: Detail; cards: Cards; open: (id: string) => void; readOnly: boolean }
/** Runs one write at a time, so a second press of Enter does not add the same thing twice. */
function useOnce() {
  const [busy, setBusy] = useState(false)
  return [busy, async (run: Promise<boolean>, then: () => void) => { setBusy(true); if (await run) then(); setBusy(false) }] as const
}

/** What is to be done, and the cards around it. */
function Task({ card: c, cards, open, readOnly }: BodyProps) {
  const [subtask, setSubtask] = useState('')
  const [busy, once] = useOnce()
  const children = cards.filter((x) => x.parent_id === c.id)
  const others = cards.filter((x) => x.id !== c.id && !c.needs.includes(x.id))
  const split = (e: FormEvent) => {
    e.preventDefault()
    if (!busy && subtask.trim()) void once(send(`/api/m/kanban/boards/${c.board_id}/cards`, 'POST', { title: subtask, status: 'todo', parent: c.id, mode: c.mode }, t('kanban.added')), () => setSubtask(''))
  }
  const item = (x: Cards[number]) => <div><Button type="button" className="textlink" onClick={() => open(x.id)}>{x.title}</Button><p className="m">{column(x.status)}</p></div>
  return (
    <>
      {c.prompt ? <section><h3>{t('kanban.prompt')}</h3><p className="cardtext">{c.prompt}</p></section> : <p className="m">{t('kanban.noTask')}</p>}
      {c.acceptance && <section><h3>{t('kanban.acceptance')}</h3><p className="cardtext">{c.acceptance}</p></section>}
      <section><KanbanFiles card={c} readOnly={readOnly} /></section>
      <section>
        <h3>{t('kanban.subtasks')}</h3>
        {!!children.length && <ul className="offers list">{children.map((x) => <li key={x.id}>{item(x)}</li>)}</ul>}
        {!readOnly && <form onSubmit={split}><TextField label={t('kanban.addSubtask')} value={subtask} onChange={setSubtask} maxLength={200} autoComplete="off" /></form>}
      </section>
      <section>
        <h3>{t('kanban.needs')}</h3>
        {c.needs.length ? (
          <ul className="offers list">
            {c.needs.map((id) => cards.find((x) => x.id === id)).filter((x) => !!x).map((x) => (
              <li key={x.id}>{item(x)}<Button type="button" className="btn small danger" aria-label={`${t('kanban.remove')}: ${x.title}`} onClick={() => send(`${at}/${c.id}/needs/${x.id}`, 'DELETE')}>{t('kanban.remove')}</Button></li>
            ))}
          </ul>
        ) : <p className="m">{t('kanban.needsNone')}</p>}
        {!readOnly && !!others.length && <Picker label={t('kanban.addNeed')} action={t('kanban.addNeed')} value="" options={others.map((x) => [x.id, x.title, { note: column(x.status) }] as const)} onChange={(id) => { if (id) void send(`${at}/${c.id}/needs/${id}`, 'PUT') }} />}
      </section>
      {!readOnly && c.status !== 'done' && <Suspense fallback={null}><KanbanT3 card={c} /></Suspense>}
    </>
  )
}

function Activity({ card: c }: { card: Detail }) {
  const [comment, setComment] = useState('')
  const [busy, once] = useOnce()
  const now = Date.now()
  const say = () => { if (!busy && comment.trim()) void once(send(`${at}/${c.id}/comments`, 'POST', { body: comment }, t('kanban.commented')), () => setComment('')) }
  return (
    <>
      <section>
        <h3>{t('kanban.comments')}</h3>
        {!!c.comments.length && (
          <ol className="messages">{c.comments.map((m) => <li key={m.id}><span className="m">{who(m.author)} · {age(m.at, now)}</span><p>{m.body}</p></li>)}</ol>
        )}
        <form onSubmit={(e) => { e.preventDefault(); say() }} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); say() } }}>
          <TextArea label={t('kanban.comment')} placeholder={t('kanban.commentHint')} value={comment} onChange={setComment} rows={3} />
          <div className="row end"><Button type="submit" className="btn" disabled={busy || !comment.trim()}>{t('kanban.send')}</Button></div>
        </form>
      </section>
      <section>
        <h3>{t('kanban.history')}</h3>
        <ul className="cardlog m">{c.events.map((e) => <li key={e.id}>{happened(e)}<span>{who(e.actor)} · {age(e.at, now)}</span></li>)}</ul>
      </section>
    </>
  )
}

function Body({ card: c, cards, open, readOnly, move, edit, remove, wide, setWide }: BodyProps & { move: (to: CardStatus) => void; edit: () => void; remove: () => void; wide: boolean; setWide: (on: boolean) => void }) {
  // Opened where the card is: what waits for review is read in its changes, a run is followed
  // in its history, and a card that never ran is about its task.
  const [tab, setTab] = useState<Tab>(c.status === 'review' && c.runs.length ? 'changes' : c.runs.length || c.status === 'waiting_input' ? 'history' : 'overview')
  const parent = cards.find((x) => x.id === c.parent_id)
  const late = c.status !== 'done' && !!c.due && c.due <= today()
  const again = async () => {
    let id = ''
    const { title, prompt, acceptance, due, labels, priority, mode, skills, interview, machine, workspace, harness, model, effort, base } = c
    if (await act(async () => { id = (await api<{ id: string }>(`/api/m/kanban/boards/${c.board_id}/cards`, 'POST', { title, prompt, acceptance, due, labels, priority, mode, skills, interview, machine, workspace, harness, model, effort, base, status: 'todo' })).id }, t('kanban.duplicated'))) open(id)
  }
  const link = () => navigator.clipboard.writeText(`${location.origin}/kanban?b=${c.board_id}&c=${c.id}`).then(() => toast.success(t('kanban.linkCopied')), () => toast.error(t('agents.copyFailed')))
  return (
    <div className="kdetail">
      <div className="kbar">
        <Button type="button" className="btn kwide" aria-pressed={wide} onClick={() => setWide(!wide)}>{t('kanban.wide')}</Button>
        <Picker label={t('kanban.moveTo')} hideLabel value={c.status} options={statuses.filter((s) => canMove(c.mode, c.status, s)).map((s) => [s, column(s)] as const)} onChange={(to) => { if (to !== c.status) move(to) }} />
        {!readOnly && <Button type="button" className="btn" onClick={edit}>{t('common.edit')}</Button>}
        <Menu>
          <MenuTrigger className="icon btn" aria-label={t('kanban.cardMenu')}><Icon name="more" size={16} /></MenuTrigger>
          <MenuContent align="end">
            <MenuItem onSelect={link}><Icon name="external" size={16} />{t('kanban.copyLink')}</MenuItem>
            {!readOnly && <MenuItem onSelect={() => void again()}><Icon name="copy" size={16} />{t('kanban.duplicate')}</MenuItem>}
            <MenuItem className="danger" onSelect={remove}><Icon name="x" size={16} />{t('common.delete')}</MenuItem>
          </MenuContent>
        </Menu>
      </div>
      {(!!parent || !!c.priority || !!c.due || !!c.labels.length) && (
        <p className="kfoot m">
          {parent && <Button type="button" className="textlink" onClick={() => open(parent.id)}>{t('kanban.partOf', { title: parent.title })}</Button>}
          {!!c.priority && <span className={`prio p${c.priority}`}><Icon name="flag" size={13} />{tx(`kanban.mark.p${c.priority}`, '')}</span>}
          {!!c.due && <span className={late ? 'warnink' : undefined}><Icon name="ren" size={13} />{t('kanban.dueOn', { date: date(c.due) })}</span>}
          {c.labels.map((l) => <span key={l} className="klabel">{l}</span>)}
        </p>
      )}
      <Segmented label={t('kanban.parts')} value={tab} options={tabs.map((x) => [x, `${t(`kanban.tab.${x}`)}${x === 'activity' && c.comments.length ? ` · ${c.comments.length}` : ''}`] as const)} onChange={setTab} />
      {/* The output of a run goes on being read while another part is looked at. */}
      <div className="kpart" hidden={tab === 'activity'}><KanbanRun card={c} readOnly={readOnly} edit={edit} view={tab === 'activity' ? 'history' : tab} /></div>
      {tab === 'overview' && <div className="kpart"><Task card={c} cards={cards} open={open} readOnly={readOnly} /></div>}
      {tab === 'activity' && <div className="kpart"><Activity card={c} /></div>}
    </div>
  )
}

/** Everything about one card. The picker at the top moves it, for keyboards and touch screens. */
export function KanbanDetail({ id, cards, labels, open, move, readOnly, onClose }: { id: string; cards: Cards; labels: string[]; open: (id: string) => void; move: (id: string, to: CardStatus) => void; readOnly: boolean; onClose: () => void }) {
  const q = useLive<Detail>(`${at}/${id}`)
  const [editing, setEditing] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [wide, setWideNow] = useState(() => localStorage.getItem(WIDE) === '1')
  const setWide = (on: boolean) => { localStorage.setItem(WIDE, on ? '1' : ''); setWideNow(on) }
  const title = q.data?.title ?? cards.find((c) => c.id === id)?.title ?? t('nav.kanban')
  return (
    <SidePanel title={title} className={wide ? 'kpanel wide' : 'kpanel'} onClose={onClose}>
      <Load q={q}>
        {(c) => (
          <>
            <Body key={c.id} wide={wide} setWide={setWide} card={c} cards={cards} open={open} move={(to) => move(c.id, to)} readOnly={readOnly} edit={() => setEditing(true)} remove={() => setRemoving(true)} />
            {editing && <CardForm board={c.board_id} card={c} labels={labels} onClose={() => setEditing(false)} />}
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
