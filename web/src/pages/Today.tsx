import { lazy, type PointerEvent, Suspense, useEffect, useRef, useState } from 'react'
import { send } from '../actions'
import type { PageProps } from '../App'
import { age, attentionTitle, date, duration, share } from '../format'
import { t, tx } from '../i18n'
import { useLive } from '../live'
import { clock, Hours, MeetingDetail, type Planned } from '../parts/Hours'
import { Invite } from '../parts/Push'
import type { Action, Item, Meeting, Rule, Suggestion, Today as Data } from '../today'
import type { Tools } from '../types'
import { Button } from '../ui/button'
import { Icon } from '../ui/icons'
import { Card, Empty, Load, Modal, PageHeader, Segmented, Skeleton } from '../ui/kit'
import { ExtLink, NavLink } from '../ui/link'
import { Picker } from '../ui/picker'

const Calendar = lazy(() => import('../parts/Calendar'))
const Approvals = lazy(() => import('../parts/Approvals'))

const URL = '/api/m/today'
const minutes = (n: number) => duration(n * 60)

const titleOf = (i: { title?: string; code?: string; params?: Item['params']; kind: string }) =>
  i.title || (i.code ? attentionTitle(i.code, i.params) : tx(`today.kind.${i.kind}`, i.kind))

const mark = (item: Item, action: Action | 'undo') => send(`${URL}/marks`, 'POST', { key: item.key, action }, t(`today.said.${action}`))

type Run = { item: Item; go: PageProps['go']; card: (i: Item) => void }

/** A link for another site, a page change for one of Orbit's own. */
function OpenLink({ item, go, className }: { item: Item; go: PageProps['go']; className: string }) {
  return item.href.startsWith('http')
    ? <ExtLink className={className} href={item.href}>{t('today.do.open')}</ExtLink>
    : <NavLink className={className} to={item.href} go={go}>{t('today.do.open')}</NavLink>
}

function Actions({ item, go, card, primary }: Run & { primary?: boolean }) {
  return (
    <div className="row todayacts">
      <OpenLink item={item} go={go} className={primary ? 'primary todayopen' : 'btn small'} />
      {item.canDone && <Button type="button" className="btn small" onClick={() => mark(item, 'done')}>{t('today.do.done')}</Button>}
      <Button type="button" className="btn small" onClick={() => mark(item, 'tomorrow')}>{t('today.do.tomorrow')}</Button>
      <Button type="button" className="btn small" onClick={() => mark(item, 'later')}>{t('today.do.later')}</Button>
      <Button type="button" className="btn small" onClick={() => mark(item, item.pinned ? 'unpin' : 'pin')}>{t(item.pinned ? 'today.do.unpin' : 'today.do.pin')}</Button>
      {item.canCard && <Button type="button" className="btn small" onClick={() => card(item)}>{t('today.do.card')}</Button>}
    </div>
  )
}

const Why = ({ item }: { item: Item }) => (
  <ul className="why" aria-label={t('today.why')}>
    {item.fresh && <li className="new">{t('today.fresh')}</li>}
    {item.reasons.slice(0, 3).map((r) => <li key={r}>{t(`today.reason.${r}`)}</li>)}
  </ul>
)

const Meta = ({ item }: { item: Item }) => (
  <p className="m">{[t(`today.kind.${item.kind}`), item.context, minutes(item.minutes)].filter(Boolean).join(' · ')}</p>
)

/** Pulled far enough, a row does what the hint says. A mouse or a keyboard has the buttons and keys instead. */
const PULL = 88
function swipe(item: Item) {
  let start: { x: number; y: number; id: number } | null = null
  let dx = 0
  const move = (el: HTMLElement, v: number) => { el.style.transform = v ? `translateX(${v}px)` : ''; el.dataset.pull = Math.abs(v) >= PULL ? (v < 0 ? 'left' : 'right') : '' }
  return {
    onPointerDown: (e: PointerEvent<HTMLElement>) => { if (e.pointerType === 'touch') { start = { x: e.clientX, y: e.clientY, id: e.pointerId }; dx = 0 } },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      if (!start || e.pointerId !== start.id) return
      const x = e.clientX - start.x
      // Scrolling the page wins until the finger clearly goes sideways.
      if (!dx && Math.abs(x) < Math.max(12, Math.abs(e.clientY - start.y) * 1.5)) return
      dx = x
      move(e.currentTarget, x)
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => {
      const x = dx
      start = null; dx = 0
      move(e.currentTarget, 0)
      if (x <= -PULL) void mark(item, 'tomorrow')
      else if (x >= PULL) void mark(item, item.canDone ? 'done' : 'pin')
    },
    onPointerCancel: (e: PointerEvent<HTMLElement>) => { start = null; dx = 0; move(e.currentTarget, 0) },
  }
}

/** J and K move through the list; one letter acts on the chosen item. Nothing happens while typing or in a dialog. */
function useKeys(items: Item[], at: number, setAt: (n: number) => void, run: Omit<Run, 'item'>) {
  const rows = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const from = e.target as HTMLElement
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || from.closest('input, textarea, select, [role=dialog], [contenteditable=true]')) return
      const k = e.key.toLowerCase()
      const step = k === 'j' || k === 'arrowdown' ? 1 : k === 'k' || k === 'arrowup' ? -1 : 0
      // Arrows keep scrolling the page until a row has the focus.
      if (step && (!k.startsWith('arrow') || from.closest('[data-row]'))) {
        e.preventDefault()
        const next = Math.max(0, Math.min(items.length - 1, at + step))
        setAt(next)
        rows.current?.querySelector<HTMLElement>(`[data-row="${next}"]`)?.focus()
        return
      }
      const item = items[at]
      if (!item) return
      if (k === 'enter' && from.hasAttribute('data-row')) item.href.startsWith('http') ? window.open(item.href, '_blank', 'noreferrer') : run.go(item.href)
      else if (k === 'd' && item.canDone) void mark(item, 'done')
      else if (k === 's') void mark(item, 'tomorrow')
      else if (k === 'l') void mark(item, 'later')
      else if (k === 'p') void mark(item, item.pinned ? 'unpin' : 'pin')
      else if (k === 'c' && item.canCard) run.card(item)
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })
  return rows
}

const SHORT = 8

function Queue({ d, go, card }: { d: Data; go: PageProps['go']; card: (i: Item) => void }) {
  const [chosen, setAt] = useState(0)
  const [all, setAll] = useState(false)
  // A long list would push the plan out of sight, most of all on a phone.
  const shown = all ? d.items : d.items.slice(0, SHORT)
  const at = Math.min(chosen, Math.max(0, shown.length - 1))
  const rows = useKeys(shown, at, setAt, { go, card })
  const [first, ...rest] = shown
  if (!first) return <Card title={t('today.next')} quiet><div className="nextone"><strong>{t('today.clear')}</strong><p className="m">{t('today.clearNote')}</p><div className="row"><NavLink to="/kanban" go={go} className="btn small">{t('today.openBoards')}</NavLink></div></div></Card>
  return (
    <div ref={rows} className="todaylist">
      <Card title={t('today.next')} note={d.jev.answer ? t(d.jev.answer.sure ? 'today.jev.sure' : 'today.jev.unsure', { pct: share(d.jev.answer.confidence * 100) }) : undefined}
        actions={d.jev.on && d.jev.close && !d.jev.answer ? <Button type="button" className="btn small" onClick={() => send(`${URL}/jev`, 'POST', undefined, t('today.jev.asked'))}>{t('today.jev.ask')}</Button> : undefined}>
        <div className="nextone swipe" data-row={0} tabIndex={0} onFocus={() => setAt(0)} aria-current={at === 0 || undefined} {...swipe(first)}>
          <h3>{titleOf(first)}</h3>
          <Meta item={first} />
          <Why item={first} />
          <Actions item={first} go={go} card={card} primary />
        </div>
      </Card>
      {rest.length > 0 && (
        <Card title={t('today.queue')} note={t('today.queueNote', { count: d.items.length - 1 })}>
          <ul className="list queue">
            {rest.map((item, i) => (
              <li key={item.key} className="swipe" data-row={i + 1} tabIndex={0} onFocus={() => setAt(i + 1)} onClick={() => setAt(i + 1)} aria-current={at === i + 1 || undefined} {...swipe(item)}>
                <div>
                  <strong>{titleOf(item)}</strong>
                  <Meta item={item} />
                  <Why item={item} />
                </div>
                {at === i + 1 ? <Actions item={item} go={go} card={card} /> : (
                  <div className="row todayacts">
                    <OpenLink item={item} go={go} className="btn small" />
                    <Button type="button" className="btn small" aria-expanded={false} aria-label={`${t('today.do.more')}: ${titleOf(item)}`} onClick={() => setAt(i + 1)}><Icon name="more" size={16} /></Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          {d.items.length > SHORT && (
            <div className="hint"><Button type="button" className="btn small" aria-expanded={all} onClick={() => setAll(!all)}>{all ? t('today.fewer') : t('today.all', { count: d.items.length })}</Button></div>
          )}
          <p className="m hint wide-only">{t('today.keys')}</p>
          <p className="m hint narrow-only">{t('today.swipe')}</p>
        </Card>
      )}
    </div>
  )
}

function CalendarSetup({ d, go }: { d: Data; go: PageProps['go'] }) {
  const [picked, setPicked] = useState('')
  const c = d.calendar
  if (c.state === 'none') {
    const id = picked || d.free[0]?.id
    return (
      <div className="pad calsetup">
        <p className="m">{t('today.calendar.none')}</p>
        {id ? (
          <div className="row">
            {d.free.length > 1 && <Picker label={t('today.calendar.pick')} hideLabel value={id} onChange={setPicked} options={d.free.map((f) => [f.id, f.name] as const)} />}
            <Button type="button" className="btn small" onClick={async () => { if (await send(`${URL}/calendar`, 'POST', { connection: id })) void send(`${URL}/calendar/sync`, 'POST', undefined, t('today.calendar.synced')) }}>{t('today.calendar.connect')}</Button>
          </div>
        ) : <div className="row"><NavLink to="/tools" go={go} className="btn small">{t('today.calendar.add')}</NavLink></div>}
      </div>
    )
  }
  return (
    <div className="pad calsetup">
      {c.missing ? <><p className="note">{t('today.calendar.approve')}</p><NavLink to="/tools/tools" go={go} className="btn small">{t('today.calendar.tools')}</NavLink></>
        : c.state !== 'live' && <p className="note">{t(c.state === 'stale' ? 'today.calendar.stale' : 'today.calendar.error')}</p>}
      <div className="row">
        <p className="m grow">{t('today.calendar.from', { name: c.name, age: age(c.ok_at, d.now * 1000) })}</p>
        <Button type="button" className="btn small" onClick={() => send(`${URL}/calendar/sync`, 'POST', undefined, t('today.calendar.synced'))}>{t('today.calendar.sync')}</Button>
        <Button type="button" className="btn small danger" onClick={() => send(`${URL}/calendar`, 'DELETE', undefined, t('today.calendar.offDone'))}>{t('today.calendar.off')}</Button>
      </div>
    </div>
  )
}

const planned = (d: Data): Planned[] => {
  const byKey = new Map(d.items.map((i) => [i.key, i]))
  return d.plan.blocks.flatMap((b) => {
    const item = 'key' in b ? byKey.get(b.key) : undefined
    return item ? [{ from: b.from, to: b.to, title: titleOf(item) + ('part' in b && b.part ? ` (${t('today.plan.part')})` : ''), href: item.href }] : []
  })
}

/** Names of what does not fit before the rest folds into a number. */
const OVER = 5

function Plan({ d, go }: { d: Data; go: PageProps['go'] }) {
  const byKey = new Map(d.items.map((i) => [i.key, i]))
  const over = d.plan.overflow.flatMap((k) => byKey.get(k) ?? [])
  const evening = d.phase === 'evening'
  const [open, setOpen] = useState<Meeting | null>(null)
  const allDay = d.events.filter((e) => e.allDay)
  return (
    <Card title={t('today.plan.title')} note={evening ? t('today.plan.evening') : t('today.plan.fits', { need: minutes(d.plan.need), free: minutes(d.plan.free) })}>
      {!evening && (
        <>
          {allDay.length > 0 && <p className="pad m">{t('today.plan.allDay')}: {allDay.map((e) => e.title || t('today.plan.meeting')).join(', ')}</p>}
          {d.plan.blocks.length > 0 || d.events.some((e) => !e.allDay)
            ? <Hours days={[d.day]} meetings={d.events} planned={planned(d)} hours={d.hours} now={d.now} go={go} onOpen={setOpen} />
            : d.items.length > 0 && <Empty>{t('today.plan.empty')}</Empty>}
          {over.length > 0 && (
            <div className="pad">
              <p className="overhead"><strong>{t('today.plan.over')}</strong> <span className="m">{t('today.plan.overNote')}</span></p>
              <ul className="over">
                {over.slice(0, OVER).map((i) => <li key={i.key}><span>{titleOf(i)}</span><Button type="button" className="btn small" aria-label={`${t('today.do.tomorrow')}: ${titleOf(i)}`} onClick={() => mark(i, 'tomorrow')}>{t('today.do.tomorrow')}</Button></li>)}
              </ul>
              {over.length > OVER && <p className="m">{t('today.cal.more', { count: over.length - OVER })}</p>}
            </div>
          )}
        </>
      )}
      <CalendarSetup d={d} go={go} />
      {d.calendar.state !== 'none' && <Invite go={go} />}
      {open && <MeetingDetail m={open} onClose={() => setOpen(null)} />}
    </Card>
  )
}

function Since({ d }: { d: Data }) {
  return (
    <Card title={t('today.since.title')} note={t('today.since.note', { time: `${date(new Date(d.since.at * 1000).toLocaleDateString('sv'))} ${clock(d.since.at)}` })}>
      {d.since.changes.length ? (
        <ul className="list">
          {d.since.changes.map((c, n) => (
            <li key={n}>
              <div>
                <p>{attentionTitle(c.code, c.params)}</p>
                <p className="m">{c.state === 'recovered' ? t('today.since.recovered', { count: c.minutes }) : t(`today.since.${c.state}`)} · {clock(c.at)}</p>
              </div>
            </li>
          ))}
        </ul>
      ) : <Empty>{t('today.since.none')}</Empty>}
    </Card>
  )
}

function DoneList({ d }: { d: Data }) {
  if (!d.done.length && d.phase !== 'evening') return null
  return (
    <Card title={t('today.done.title')} note={d.phase === 'evening' ? t('today.done.carry', { count: d.items.length }) : undefined}>
      {d.done.length ? (
        <ul className="list">
          {d.done.map((x) => (
            <li key={x.key}>
              <div><p>{titleOf(x)}</p><p className="m">{t(`today.kind.${x.kind}`)} · {clock(x.at)}</p></div>
              {(x.key.startsWith('mail:') || x.key.startsWith('pr:')) && <Button type="button" className="btn small" aria-label={`${t('today.do.undo')}: ${titleOf(x)}`} onClick={() => send(`${URL}/marks`, 'POST', { key: x.key, action: 'undo' }, t('today.said.undo'))}>{t('today.do.undo')}</Button>}
            </li>
          ))}
        </ul>
      ) : <Empty>{t('today.since.none')}</Empty>}
    </Card>
  )
}

const what = (r: Rule | Suggestion) => (r.code ? `"${attentionTitle(r.code, r.params)}"` : `${t(`today.kind.${r.kind}`)}: ${r.label}`)

function Learned({ d }: { d: Data }) {
  if (!d.rules.length && !d.suggestions.length) return null
  const save = (pattern: string, effect: string, said: string) => send(`${URL}/rules`, 'POST', { pattern, effect }, said)
  return (
    <Card title={t('today.rules.title')} note={t('today.rules.note')}>
      <ul className="list">
        {d.suggestions.map((s) => (
          <li key={s.pattern}>
            <div><p>{t(`today.rules.${s.effect === 'raise' ? 'raise' : 'lower'}`, { what: what(s), count: s.days })}</p></div>
            <div className="row">
              <Button type="button" className="btn small" onClick={() => save(s.pattern, s.effect, t('today.rules.saved'))}>{t('today.rules.yes')}</Button>
              {s.effect === 'lower' && <Button type="button" className="btn small" onClick={() => save(s.pattern, 'hide', t('today.rules.saved'))}>{t('today.rules.hide')}</Button>}
              <Button type="button" className="btn small" onClick={() => save(s.pattern, 'no', t('today.rules.dismissed'))}>{t('today.rules.no')}</Button>
            </div>
          </li>
        ))}
        {d.rules.map((r) => (
          <li key={r.id}>
            <div><p>{what(r)}</p><p className="m">{t(`today.rules.effect.${r.effect}`)}</p></div>
            <Button type="button" className="btn small danger" aria-label={`${t('today.rules.remove')}: ${what(r)}`} onClick={() => send(`${URL}/rules/${r.id}`, 'DELETE', undefined, t('today.rules.removed'))}>{t('today.rules.remove')}</Button>
          </li>
        ))}
      </ul>
    </Card>
  )
}

function Waiting({ wanted }: { wanted: string }) {
  const tools = useLive<Tools>('/api/m/tools/list')
  return tools.data ? <Suspense fallback={null}><Approvals data={tools.data} wanted={wanted} /></Suspense> : null
}

function BoardChoice({ item, boards, onClose }: { item: Item; boards: Data['boards']; onClose: () => void }) {
  const [board, setBoard] = useState(boards[0]?.id ?? '')
  const make = async () => { onClose(); await send(`${URL}/card`, 'POST', { key: item.key, board }, t('today.said.card')) }
  return (
    <Modal title={t('today.pickBoard')} onClose={onClose}>
      {boards.length ? <Picker label={t('today.board')} value={board} onChange={setBoard} options={boards.map((b) => [b.id, b.name] as const)} /> : <p className="m">{t('today.noBoard')}</p>}
      <div className="row end">
        <Button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</Button>
        <Button type="button" className="primary" disabled={!board} onClick={make}>{t('today.do.card')}</Button>
      </div>
    </Modal>
  )
}

export default function Today({ go, url }: PageProps) {
  const calendar = new URLSearchParams(url.split('?')[1]).get('view') === 'calendar'
  const q = useLive<Data>(`${URL}/list`)
  const [carding, setCarding] = useState<Item | null>(null)
  const d = q.data
  const card = (item: Item) => {
    if (d?.boards.length === 1) void send(`${URL}/card`, 'POST', { key: item.key, board: d.boards[0].id }, t('today.said.card'))
    else setCarding(item)
  }
  return (
    <>
      <PageHeader title={t('today.title')} lead={d ? `${date(d.day)} · ${t(`today.phase.${d.phase}`)}` : undefined}>
        <Segmented label={t('today.title')} value={calendar ? 'calendar' : 'focus'} onChange={(v) => go(v === 'calendar' ? '/today?view=calendar' : '/today')} options={[['focus', t('today.cal.focus')], ['calendar', t('today.cal.calendar')]] as const} />
        {!calendar && d && d.items.length > 0 && d.phase !== 'evening' && (d.plan.accepted
          ? <Button type="button" className="btn" onClick={() => send(`${URL}/accept`, 'DELETE', undefined, t('today.unaccepted'))}>{t('today.unaccept')}</Button>
          : <Button type="button" className="primary" onClick={() => send(`${URL}/accept`, 'POST', undefined, t('today.accepted'))}>{t('today.accept')}</Button>)}
      </PageHeader>
      <Load q={q} rows={6}>
        {(d) => {
          if (calendar) return <Suspense fallback={<Skeleton rows={10} />}><Calendar go={go} today={d.day} planned={planned(d)}><CalendarSetup d={d} go={go} /><Invite go={go} /></Calendar></Suspense>
          const approval = d.items.find((i) => i.kind === 'approval')
          return (
            <>
              {d.problems.filter((p) => p !== 'calendar').map((p) => <p key={p} className="banner" role="status">{t(`today.problem.${p}`)}</p>)}
              <div className="master today">
                <div className="todaymain">
                  {d.phase === 'evening' && <DoneList d={d} />}
                  {approval && <Waiting wanted={approval.key.slice('approval:'.length)} />}
                  <Queue d={d} go={go} card={card} />
                </div>
                <div className="todayside">
                  <Plan d={d} go={go} />
                  <Since d={d} />
                  {d.phase !== 'evening' && <DoneList d={d} />}
                  <Learned d={d} />
                </div>
              </div>
            </>
          )
        }}
      </Load>
      {carding && d && <BoardChoice item={carding} boards={d.boards} onClose={() => setCarding(null)} />}
    </>
  )
}
