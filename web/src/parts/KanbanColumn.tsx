import { useEffect, useMemo, useState, type DragEvent, type FormEvent } from 'react'
import { send } from '../actions'
import { reason } from '../api'
import { date, number, today } from '../format'
import { harnessName } from '../harness'
import { t, tx } from '../i18n'
import { type CardStatus, type Group, groupOf, overlaps, quietFor, startable, STUCK_AFTER } from '../kanban'
import { modelName } from '../models'
import type { KanbanView } from '../types'
import { Button } from '../ui/button'
import { TextField } from '../ui/form'
import { Icon } from '../ui/icons'
import { Tip } from '../ui/tooltip'
import { HarnessDot } from './HarnessTag'
import type { BoardSession } from './Herdr'
import { Clock } from './KanbanClock'

export type Card = KanbanView['cards'][number]
const PAGE = 50
/** Columns the owner folded or opened by hand. The others fold while they are empty. */
const FOLDED = 'orbit.kanban.folded', OPENED = 'orbit.kanban.opened'
/** The way of most cards. These stay open, also when empty. */
const MAIN: readonly Group['id'][] = ['ready', 'running', 'review']

/** Whether a card waits for the owner. */
export const needsYou = (c: Card) => c.status === 'waiting_input' || c.status === 'review' || (c.status === 'in_progress' && !!c.run?.progress.asks?.length)

/** Says so when a running agent has been quiet for long. */
function Quiet({ at, from }: { at?: number; from: number }) {
  const [now, setNow] = useState(() => Date.now() / 1000)
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now() / 1000), 30_000)
    return () => clearInterval(id)
  }, [])
  const quiet = quietFor(at, from, now)
  if (quiet < STUCK_AFTER) return null
  return <p className="kstate warn kstuck"><Icon name="alert" size={14} />{t('kanban.face.stuck', { minutes: Math.floor(quiet / 60) })}</p>
}

/** What the run of a card is about right now. Only what holds for the column the card is in. */
function RunFace({ card: c, answer }: { card: Card; answer: () => void }) {
  const r = c.run
  if (!r) return null
  const p = r.progress
  if (c.status === 'in_progress') {
    if (c.waiting) return <p className="kstate warn"><Icon name="clock" size={14} />{t('kanban.run.waitingFor')}</p>
    if (p.asks?.length) return <p className="kstate warn"><Icon name="alert" size={14} />{t('kanban.face.asks', { tool: p.asks[0].tool })}</p>
    if (r.state !== 'running' && r.state !== 'queued') return null
    return (
      <div className="klive">
        <Quiet at={p.at} from={r.started_at} />
        <p><i className="working" aria-hidden="true" /><span className="now">{p.now || t(r.state === 'queued' ? 'kanban.run.state.queued' : 'kanban.face.thinking')}</span></p>
        {!!p.total && p.total <= 12 && <span className="ksteps" aria-hidden="true">{Array.from({ length: p.total }, (_, i) => <i key={i} data-done={i < (p.done ?? 0) ? '' : undefined} />)}</span>}
        <p className="m mono"><span>{p.total ? t('kanban.face.step', { done: p.done ?? 0, total: p.total }) : p.tools ? t('kanban.face.tools', { count: p.tools }) : ''}</span><Clock from={r.started_at} to={0} /></p>
      </div>
    )
  }
  if (c.status === 'waiting_input' && r.question) {
    return (
      <div className="kask">
        <p>{r.question.question}</p>
        <Button type="button" className="btn small" onClick={answer}>{t('kanban.face.answer')}</Button>
      </div>
    )
  }
  if (c.status === 'review' || c.status === 'done') {
    const checks = (p.passed ?? 0) + (p.failed ?? 0)
    return (
      <>
        {!!p.files && <p className="kdiff mono"><span className="added">{`+${number(p.add ?? 0)}`}</span><span className="removed">{`−${number(p.del ?? 0)}`}</span><span className="m">{t('kanban.ship.files', { count: p.files })}</span></p>}
        {c.status === 'review' && !!checks && <p className={`kstate ${p.failed ? 'bad' : 'ok'}`}><Icon name={p.failed ? 'fail' : 'okay'} size={14} />{p.failed ? t('kanban.face.checksFailed', { count: p.failed }) : t('kanban.face.checksPassed')}</p>}
        {c.status === 'done' && !!r.pushed_at && <p className="m mono">{t('kanban.face.pushed')}</p>}
      </>
    )
  }
  if ((c.status === 'failed' || c.status === 'todo') && r.state === 'failed') return <p className="kstate bad"><Icon name="fail" size={14} /><span>{tx(`kanban.run.code.${r.code}`, reason(r.code, t('kanban.run.state.failed')))}</span></p>
  return null
}

function Face({ card: c, all, clash, open, answer }: { card: Card; all: Map<string, Card>; clash?: string[]; open: () => void; answer: () => void }) {
  const children = [...all.values()].filter((x) => x.parent_id === c.id)
  const waits = c.needs.filter((id) => all.get(id)?.status !== 'done').length
  const late = c.status !== 'done' && !!c.due && c.due <= today()
  const run = c.mode === 'managed' && !!c.harness
  // What ran is the run's own. What the card says is only about the run that comes next.
  const ran = run && c.run ? c.run : null
  const harness = ran?.harness ?? c.harness
  const model = ran ? ran.model : c.model
  const where = run ? [c.workspace, c.machine === 'auto' ? t('kanban.run.any') : c.run?.machine === c.machine ? c.run.machine_name : ''].filter(Boolean).join(' · ') : ''
  return (
    <>
      {(where || !!c.priority || c.status === 'blocked' || c.status === 'failed') && (
        <p className="ktop mono"><span className="where">{where}</span>{(c.status === 'blocked' || c.status === 'failed') && <span className={`kchip ${c.status}`}>{t(`kanban.status.${c.status}`)}</span>}{!!c.priority && <span className={`prio p${c.priority}`}><Icon name="flag" size={12} />{t(`kanban.level.p${c.priority as 1 | 2 | 3}`)}</span>}</p>
      )}
      <Button type="button" className="ktitle" data-card={c.id} onClick={open}>{c.title}</Button>
      {run && <p className="kwith"><HarnessDot id={harness} /><span>{harnessName(harness)}</span>{(model || (!ran && c.effort)) && <span className="m">{[model && modelName(harness, model), !ran && c.effort && tx(`kanban.effort.${c.effort}`, c.effort)].filter(Boolean).join(' · ')}</span>}</p>}
      {ran && harness !== c.harness && <p className="m">{t('kanban.nextRun', { harness: harnessName(c.harness) })}</p>}
      {ran?.branch && <p className="kbranch mono m">{ran.branch}</p>}
      <RunFace card={c} answer={answer} />
      {!!clash && <p className="kstate warn"><Icon name="alert" size={14} /><span>{t('kanban.face.clash', { cards: clash.join(', ') })}</span></p>}
      {(!!c.labels.length || !!c.due || !!waits || !!children.length || !!c.comments) && (
        <p className="kfoot m">
          {c.labels.map((l) => <span key={l} className="klabel">{l}</span>)}
          {!!c.due && <span className={late ? 'warnink' : undefined}><Icon name="ren" size={13} />{late ? t('kanban.dueOn', { date: date(c.due) }) : date(c.due)}</span>}
          {!!waits && <span><Icon name="lock" size={13} />{t('kanban.needCount', { count: waits })}</span>}
          {!!children.length && <span><Icon name="check" size={13} />{t('kanban.subtaskCount', { done: children.filter((x) => x.status === 'done').length, total: children.length })}</span>}
          {!!c.comments && <span><Icon name="chat" size={13} /><span aria-hidden="true">{number(c.comments)}</span><span className="sr">{t('kanban.commentCount', { count: c.comments })}</span></span>}
        </p>
      )}
    </>
  )
}

/** A session started by hand in Herdr. It is no card: it can not be moved or changed. */
function Session({ session: s, open }: { session: BoardSession; open: () => void }) {
  const files = s.files.length + s.more
  return (
    <li className={`kcard kherdr${s.state === 'blocked' ? ' you' : ''}`}>
      <p className="ktop mono"><span className="where">{`${s.folder} · ${s.name}`}</span><span className="kchip">{t('kanban.herdr.tag')}</span></p>
      <Button type="button" className="ktitle" onClick={open}>{s.branch || s.folder}</Button>
      <p className="kwith"><HarnessDot id="claude" /><span>{harnessName('claude')}</span><span className="m">{s.id}</span></p>
      <p className={`kstate${s.state === 'blocked' ? ' warn' : ''}`}>
        {s.state === 'blocked' ? <Icon name="alert" size={14} /> : <i className="working" aria-hidden="true" />}
        <span>{tx(`kanban.herdr.state.${s.state}`, s.state)}{s.kind && ` · ${tx(`kanban.herdr.kind.${s.kind}`, s.kind)}`}</span>
      </p>
      <p className="m">{s.no_diff ? t('kanban.herdr.noDiff') : t('kanban.herdr.files', { count: files })}</p>
    </li>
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

const listed = (key: string) => (localStorage.getItem(key) ?? '').split(' ').filter(Boolean)

type Props = {
  board: string; group: Group; cards: Card[]; all: Map<string, Card>; readOnly: boolean
  /** The card being dragged, and whether it may be dropped here. */
  dragged: string | null; accepts: boolean
  onDrag: (id: string | null) => void; onDrop: (before: string | null) => void; open: (id: string) => void; answer: (id: string) => void
  sessions: BoardSession[]; openSession: () => void
}

export function KanbanColumn({ board, group, cards, all, readOnly, dragged, accepts, onDrag, onDrop, open, answer, sessions, openSession }: Props) {
  const status = group.id
  const [adding, setAdding] = useState(false)
  const [shown, setShown] = useState(PAGE)
  const [choice, setChoice] = useState<'folded' | 'opened' | null>(() => (listed(FOLDED).includes(status) ? 'folded' : listed(OPENED).includes(status) ? 'opened' : null))
  const count = cards.length + sessions.length
  // A session that waits for the owner is not hidden by a column folded by itself.
  const folded = !adding && (choice ? choice === 'folded' : !count && !MAIN.includes(status))
  const fold = () => {
    const next = folded ? 'opened' : 'folded'
    for (const [key, on] of [[FOLDED, next === 'folded'], [OPENED, next === 'opened']] as const) localStorage.setItem(key, [...listed(key).filter((s) => s !== status), ...(on ? [status] : [])].join(' '))
    setChoice(next)
  }
  /** Where the dragged card would land: in front of a card, or null for the end. */
  const [spot, setSpot] = useState<string | null | undefined>(undefined)
  const name = t(`kanban.group.${status}`)
  const clashes = useMemo(() => overlaps([...all.values()]), [all])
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
      data-status={group.drop}
      className={`kcol${folded ? ' folded' : ''}${dragged && !accepts ? ' no' : ''}${target !== undefined ? ' over' : ''}`} aria-label={name}
      onDragOver={(e) => over(e, null)}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as globalThis.Node | null)) setSpot(undefined) }}
      onDrop={(e) => { if (!accepts) return; e.preventDefault(); setSpot(undefined); onDrop(spot ?? null) }}
    >
      {folded ? (
        <Button type="button" className="krail" aria-expanded={false} aria-label={`${t('kanban.unfold', { column: name })} (${count})`} onClick={fold}>
          <span className="count num">{count}</span><h2>{name}</h2>
        </Button>
      ) : (
        <header>
          <h2>{name}</h2><span className="count num">{count}</span>
          <Tip text={t('kanban.fold', { column: name })}><Button type="button" className="icon fold" aria-expanded aria-label={t('kanban.fold', { column: name })} onClick={fold}><Icon name="left" size={14} /></Button></Tip>
          {!readOnly && startable.includes(group.drop) && <Button type="button" className="icon" aria-expanded={adding} aria-label={t('kanban.addTo', { column: name })} onClick={() => setAdding(!adding)}><Icon name={adding ? 'x' : 'plus'} size={16} /></Button>}
        </header>
      )}
      {adding && <QuickAdd board={board} status={group.drop} onClose={() => setAdding(false)} />}
      {!folded && !count && !adding && <p className="m empty-column">{t(`kanban.emptyColumn.${group.drop}`)}</p>}
      <ul hidden={folded}>
        {sessions.map((s) => <Session key={`${s.machine}/${s.id}`} session={s} open={openSession} />)}
        {cards.slice(0, shown).map((c, i) => (
          <li
            key={c.id} draggable={!readOnly} className={`kcard${needsYou(c) ? ' you' : c.status === 'in_progress' && c.run?.state === 'running' ? ' live' : ''}${dragged === c.id ? ' held' : ''}${target === c.id ? ' before' : ''}`}
            // A card that changes column glides there, where the browser can do that.
            style={{ viewTransitionName: c.id }}
            onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', c.title); onDrag(c.id) }}
            onDragEnd={() => onDrag(null)}
            onDragOver={(e) => over(e, half(e, i))}
          >
            <Face card={c} all={all} clash={clashes.get(c.id)} open={() => open(c.id)} answer={() => answer(c.id)} />
          </li>
        ))}
      </ul>
      {!folded && cards.length > shown && <Button type="button" className="btn small" onClick={() => setShown(shown + PAGE)}>{t('kanban.more', { count: Math.min(PAGE, cards.length - shown) })}</Button>}
    </section>
  )
}
