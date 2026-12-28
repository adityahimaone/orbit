import { lazy, type PointerEvent, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { act, send } from '../actions'
import { api } from '../api'
import type { PageProps } from '../App'
import { attentionTitle, date, duration, share } from '../format'
import { t, tx } from '../i18n'
import { useLive } from '../live'
import { AccountFilterBar, CalendarsModal } from '../parts/CalendarAccounts'
import { clock, Hours, MeetingDetail, nameOf, type Planned } from '../parts/Hours'
import { Invite } from '../parts/Push'
import type { Action, Item, Kind, Meeting, Rule, Suggestion, Today as Data } from '../today'
import type { Tools } from '../types'
import { Button } from '../ui/button'
import { Icon, type IconName } from '../ui/icons'
import { Card, Dot, Empty, Load, Modal, PageHeader, Roll, Segmented, Skeleton } from '../ui/kit'
import { ExtLink, NavLink } from '../ui/link'
import { Picker } from '../ui/picker'

const Calendar = lazy(() => import('../parts/Calendar'))
const Approvals = lazy(() => import('../parts/Approvals'))

const URL = '/api/m/today'
const minutes = (n: number) => duration(n * 60)

const titleOf = (i: { title?: string; code?: string; params?: Item['params']; kind: string }) =>
  i.title || (i.code ? attentionTitle(i.code, i.params) : tx(`today.kind.${i.kind}`, i.kind))

const kindIcon: Record<Kind, IconName> = {
  card: 'board',
  mail: 'mail',
  pr: 'git',
  approval: 'shield',
  attention: 'pulse',
}

// Done, Tomorrow and Later take the item off the list, so their toast offers the way back.
const mark = (item: Item, action: Action) => {
  const post = (a: Action | 'undo') => () => api(`${URL}/marks`, 'POST', { key: item.key, action: a })
  const title = t(`today.said.${action}`)
  const back = action === 'done' || action === 'tomorrow' || action === 'later'
  return act(post(action), back ? { title, action: { label: t('today.do.undo'), onAction: () => act(post('undo'), t('today.said.undo')) } } : title)
}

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

const reasonTone = (r: string) => (r === 'broken' || r === 'overdue' ? 'danger' : r === 'pinned' || r === 'jev' ? 'accent' : r === 'warning' || r === 'due_today' || r === 'urgent_mail' ? 'warn' : undefined)

const Why = ({ item }: { item: Item }) => (
  <ul className="why" aria-label={t('today.why')}>
    {item.fresh && <li className="new">{t('today.fresh')}</li>}
    {item.reasons.slice(0, 3).map((r) => <li key={r} data-tone={reasonTone(r)}>{t(`today.reason.${r}`)}</li>)}
  </ul>
)

const Meta = ({ item }: { item: Item }) => (
  <p className="m todaymeta">
    <span className="kindpill"><Icon name={kindIcon[item.kind]} size={13} />{t(`today.kind.${item.kind}`)}</span>
    {item.context && <span className="metacontext">{item.context}</span>}
    <span className="metatime">{item.measured ? t('today.measured', { time: minutes(item.minutes) }) : minutes(item.minutes)}</span>
  </p>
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

/** Executive summary strip: open/meetings/done counts, day capacity bar, and live or next meeting. */
function DayPulse({ d, onOpen }: { d: Data; onOpen: (m: Meeting) => void }) {
  const timed = d.events.filter((e) => !e.allDay && !e.free)
  const meetingMin = Math.round(timed.reduce((n, e) => n + Math.max(0, e.to - e.from), 0) / 60)
  const plannedMin = Math.min(d.plan.need, d.plan.free)
  const freeMin = Math.max(0, d.plan.free - plannedMin)
  const total = Math.max(1, meetingMin + plannedMin + freeMin)
  const live = timed.find((e) => e.from <= d.now && d.now < e.to)
  const next = live ?? timed.find((e) => e.from > d.now)
  const minsUntil = next && !live ? Math.max(1, Math.ceil((next.from - d.now) / 60)) : 0
  return (
    <section className="card pulsecard" aria-label={t('today.pulse.capacity')}>
      <div className="well pulsegrid">
        <div className="pulsestats">
          <div className="pulsestat">
            <span className="m">{t('today.pulse.open')}</span>
            <strong><Roll text={String(d.items.length)} /></strong>
          </div>
          <div className="pulsestat">
            <span className="m">{t('today.pulse.meetings')}</span>
            <strong><Roll text={String(timed.length)} /></strong>
          </div>
          <div className="pulsestat">
            <span className="m">{t('today.pulse.done')}</span>
            <strong><Roll text={String(d.done.length)} /></strong>
          </div>
        </div>

        <div className="pulsecap">
          <div className="pulsecaphead">
            <span className="m">{t('today.pulse.capacity')}</span>
            <span className="pulsecaplegend">
              {meetingMin > 0 && <span className="capitem meeting">{t('today.pulse.meetingsTime', { time: minutes(meetingMin) })}</span>}
              {plannedMin > 0 && <span className="capitem planned">{t('today.pulse.plannedTime', { time: minutes(plannedMin) })}</span>}
              <span className="capitem free">{t('today.pulse.freeTime', { time: minutes(freeMin) })}</span>
              {d.plan.overflow.length > 0 && <span className="capitem over">{t('today.pulse.overTime', { count: d.plan.overflow.length })}</span>}
            </span>
          </div>
          <div className="captrack" aria-hidden="true">
            {meetingMin > 0 && <i className="capseg meeting" style={{ width: `${(meetingMin / total) * 100}%` }} />}
            {plannedMin > 0 && <i className="capseg planned" style={{ width: `${(plannedMin / total) * 100}%` }} />}
          </div>
        </div>

        {next && (
          <div className={`pulsenext${live ? ' live' : ''}`}>
            <Button type="button" className="pulsenextbtn" onClick={() => onOpen(next)}>
              <span className="pulsenextkicker">
                <i className={`pulsedot${live ? ' live' : ''}`} data-cal={next.color ?? 0} aria-hidden="true" />
                {live ? t('today.pulse.now') : t('today.pulse.upNext', { time: clock(next.from) })}
                {!live && minsUntil <= 60 && <span className="pulsenexteta"> · {t('today.pulse.inMin', { n: minsUntil })}</span>}
              </span>
              <strong>{nameOf(next)}</strong>
              {d.calendars.length > 1 && next.accountName && <span className="m">{next.accountName}</span>}
            </Button>
            {next.join && <ExtLink className="primary todayopen" href={next.join}>{t('today.cal.join')}</ExtLink>}
          </div>
        )}
      </div>
    </section>
  )
}

const SHORT = 8

function Queue({ d, go, card }: { d: Data; go: PageProps['go']; card: (i: Item) => void }) {
  const [chosen, setAt] = useState(0)
  const [all, setAll] = useState(false)
  const [kind, setKind] = useState<Kind | 'all'>('all')
  const [first, ...restAll] = d.items
  const kinds = useMemo(() => {
    const counts = new Map<Kind, number>()
    for (const i of restAll) counts.set(i.kind, (counts.get(i.kind) ?? 0) + 1)
    return [...counts.entries()]
  }, [restAll])
  const filteredRest = kind === 'all' ? restAll : restAll.filter((i) => i.kind === kind)
  // A long list would push the plan out of sight, most of all on a phone.
  const shownRest = all ? filteredRest : filteredRest.slice(0, SHORT - 1)
  const shown = first ? [first, ...shownRest] : []
  const at = Math.min(chosen, Math.max(0, shown.length - 1))
  const rows = useKeys(shown, at, setAt, { go, card })
  if (!first) {
    return (
      <Card title={t('today.next')} quiet>
        <div className="nextone">
          <strong>{t('today.clear')}</strong>
          <p className="m">{t('today.clearNote')}</p>
          <div className="row"><NavLink to="/kanban" go={go} className="btn small">{t('today.openBoards')}</NavLink></div>
        </div>
      </Card>
    )
  }
  return (
    <div ref={rows} className="todaylist">
      <Card
        title={t('today.next')}
        className="herocard"
        note={d.jev.answer ? t(d.jev.answer.sure ? 'today.jev.sure' : 'today.jev.unsure', { pct: share(d.jev.answer.confidence * 100) }) : undefined}
        actions={d.jev.on && d.jev.close && !d.jev.answer ? <Button type="button" className="btn small" onClick={() => send(`${URL}/jev`, 'POST', undefined, t('today.jev.asked'))}>{t('today.jev.ask')}</Button> : undefined}
      >
        <div className="nextone swipe" data-row={0} tabIndex={0} onFocus={() => setAt(0)} aria-current={at === 0 || undefined} {...swipe(first)}>
          <Meta item={first} />
          <h3>{titleOf(first)}</h3>
          <Why item={first} />
          <Actions item={first} go={go} card={card} primary />
        </div>
      </Card>
      {restAll.length > 0 && (
        <Card title={t('today.queue')} note={t('today.queueNote', { count: restAll.length })}>
          {kinds.length > 1 && (
            <div className="queuefilters" role="group" aria-label={t('today.filter.label')}>
              <Button type="button" className="qchip" aria-pressed={kind === 'all'} onClick={() => setKind('all')}>
                <span>{t('today.filter.all')}</span><b>{restAll.length}</b>
              </Button>
              {kinds.map(([k, count]) => (
                <Button key={k} type="button" className="qchip" aria-pressed={kind === k} onClick={() => setKind(k)}>
                  <Icon name={kindIcon[k]} size={12} />
                  <span>{t(`today.kind.${k}`)}</span>
                  <b>{count}</b>
                </Button>
              ))}
            </div>
          )}
          {shownRest.length > 0 ? (
            <ul className="list queue">
              {shownRest.map((item, i) => (
                <li key={item.key} className="swipe" data-row={i + 1} tabIndex={0} onFocus={() => setAt(i + 1)} onClick={() => setAt(i + 1)} aria-current={at === i + 1 || undefined} {...swipe(item)}>
                  <div className="queuerow">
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
          ) : (
            <div className="pad">
              <p className="m">{t('today.filter.empty')}</p>
              <div className="row"><Button type="button" className="btn small" onClick={() => setKind('all')}>{t('today.filter.reset')}</Button></div>
            </div>
          )}
          {filteredRest.length > SHORT - 1 && (
            <div className="hint"><Button type="button" className="btn small" aria-expanded={all} onClick={() => setAll(!all)}>{all ? t('today.fewer') : t('today.all', { count: filteredRest.length })}</Button></div>
          )}
          <p className="m hint wide-only">{t('today.keys')}</p>
          <p className="m hint narrow-only">{t('today.swipe')}</p>
        </Card>
      )}
    </div>
  )
}

function CalendarFooter({ d, go, onManage }: { d: Data; go: PageProps['go']; onManage: () => void }) {
  const [picked, setPicked] = useState('')
  if (!d.calendars.length) {
    const id = picked || d.free[0]?.id
    return (
      <div className="pad calsetup">
        <p className="m">{t('today.calendar.none')}</p>
        {id ? (
          <div className="row">
            {d.free.length > 1 && <Picker label={t('today.calendar.pick')} hideLabel value={id} onChange={setPicked} options={d.free.map((f) => [f.id, f.name] as const)} />}
            <Button type="button" className="btn small" onClick={async () => { if (await send(`${URL}/calendar`, 'POST', { connection: id }, t('today.calendar.added'))) void send(`${URL}/calendar/sync`, 'POST', undefined, t('today.calendar.synced')) }}>{t('today.calendar.connect')}</Button>
          </div>
        ) : <div className="row"><NavLink to="/tools" go={go} className="btn small">{t('today.calendar.add')}</NavLink></div>}
      </div>
    )
  }
  const anyMissing = d.calendars.some((c) => c.missing)
  const anyIssue = d.calendar.state !== 'live'
  if (!anyMissing && !anyIssue && !d.free.length) return null
  return (
    <div className="pad calsetup">
      {anyMissing ? (
        <div className="row">
          <p className="note grow">{t('today.calendar.approve')}</p>
          <NavLink to="/tools/tools" go={go} className="btn small">{t('today.calendar.tools')}</NavLink>
        </div>
      ) : anyIssue && <p className="note">{t(d.calendar.state === 'stale' ? 'today.calendar.stale' : 'today.calendar.error')}</p>}
      {d.free.length > 0 && (
        <div className="row">
          <p className="m grow">{t('today.calendar.combined')}</p>
          <Button type="button" className="btn small" onClick={onManage}>
            <Icon name="plus" size={14} />
            <span>{t('today.calendar.connectMore')}</span>
          </Button>
        </div>
      )}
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
const PLAN_SHORT = 6

type PlanEntry = { from: number; to: number; meeting?: Meeting; planned?: Planned }

function PlanAgenda({ entries, now, multi, go, onOpen }: { entries: PlanEntry[]; now: number; multi: boolean; go: PageProps['go']; onOpen: (m: Meeting) => void }) {
  const [all, setAll] = useState(false)
  const shown = all ? entries : entries.slice(0, PLAN_SHORT)
  return (
    <>
      <ul className="planagenda">
        {shown.map((x, i) => {
          const active = x.from <= now && now < x.to
          const body = (
            <>
              <span className="plantime">
                <b>{clock(x.from)}</b>
                <span>{clock(x.to)}</span>
              </span>
              <i className={`planbar${x.meeting ? ' meeting' : ' planned'}${x.meeting?.free ? ' free' : ''}`} data-cal={x.meeting?.color ?? 0} aria-hidden="true" />
              <span className="planinfo">
                <strong>{x.meeting ? nameOf(x.meeting) : x.planned!.title}</strong>
                {(active || (multi && x.meeting?.accountName) || x.meeting?.where) && (
                  <span className="m planmeta">
                    {active && <span className="plannow">{t('today.plan.now')}</span>}
                    {multi && x.meeting?.accountName && <span>{x.meeting.accountName}</span>}
                    {x.meeting?.where && <span>{x.meeting.where}</span>}
                  </span>
                )}
              </span>
            </>
          )
          return (
            <li key={i} className={`planrow${x.meeting ? ' meeting' : ' planned'}${active ? ' active' : ''}`} data-cal={x.meeting?.color ?? 0}>
              {x.meeting ? (
                <>
                  <Button type="button" className="planrowbtn" onClick={() => onOpen(x.meeting!)}>{body}</Button>
                  {x.meeting.join && <ExtLink className="btn small" href={x.meeting.join}>{t('today.cal.join')}</ExtLink>}
                </>
              ) : x.planned!.href.startsWith('http') ? (
                <ExtLink className="planrowbtn" href={x.planned!.href}>{body}</ExtLink>
              ) : (
                <NavLink className="planrowbtn" to={x.planned!.href} go={go}>{body}</NavLink>
              )}
            </li>
          )
        })}
      </ul>
      {entries.length > PLAN_SHORT && (
        <div className="hint">
          <Button type="button" className="btn small" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? t('today.plan.fewerBlocks') : t('today.plan.moreBlocks', { count: entries.length })}
          </Button>
        </div>
      )}
    </>
  )
}

function Plan({ d, go, onOpen, onManage }: { d: Data; go: PageProps['go']; onOpen: (m: Meeting) => void; onManage: () => void }) {
  const [hidden, setHidden] = useState<Set<string>>(() => new Set())
  const [mode, setMode] = useState<'agenda' | 'timeline'>('agenda')
  const byKey = new Map(d.items.map((i) => [i.key, i]))
  const over = d.plan.overflow.flatMap((k) => byKey.get(k) ?? [])
  const evening = d.phase === 'evening'
  const visibleEvents = d.events.filter((e) => !e.account || !hidden.has(e.account))
  const allDay = visibleEvents.filter((e) => e.allDay)
  const planBlocks = useMemo(() => planned(d), [d])
  const entries = useMemo<PlanEntry[]>(() => [
    ...visibleEvents.filter((e) => !e.allDay).map((meeting) => ({ from: meeting.from, to: meeting.to, meeting })),
    ...planBlocks.map((p) => ({ from: p.from, to: p.to, planned: p })),
  ].sort((a, b) => a.from - b.from || a.to - b.to), [visibleEvents, planBlocks])
  const hasSchedule = entries.length > 0
  const toggle = (id: string) => setHidden((prev) => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  return (
    <Card
      title={t('today.plan.title')}
      note={evening ? t('today.plan.evening') : t('today.plan.fits', { need: minutes(d.plan.need), free: minutes(d.plan.free) })}
      actions={!evening && hasSchedule ? (
        <Segmented
          label={t('today.plan.mode')}
          value={mode}
          onChange={setMode}
          options={[['agenda', t('today.plan.agenda')], ['timeline', t('today.plan.timeline')]] as const}
        />
      ) : undefined}
    >
      {d.calendars.length > 0 && <AccountFilterBar accounts={d.calendars} hidden={hidden} onToggle={toggle} onManage={onManage} compact />}
      {!evening && (
        <>
          {allDay.length > 0 && (
            <div className="alldaystrip">
              <span className="m">{t('today.plan.allDay')}</span>
              <div className="alldaychips">
                {allDay.map((e, i) => (
                  <Button key={i} type="button" className="calchip meeting" data-cal={e.color ?? 0} onClick={() => onOpen(e)}>
                    <span>{nameOf(e)}</span>
                  </Button>
                ))}
              </div>
            </div>
          )}
          {hasSchedule ? (
            mode === 'agenda' ? (
              <PlanAgenda entries={entries} now={d.now} multi={d.calendars.length > 1} go={go} onOpen={onOpen} />
            ) : (
              <div className="planhours-scroll">
                <Hours days={[d.day]} meetings={visibleEvents} planned={planBlocks} hours={d.hours} now={d.now} go={go} onOpen={onOpen} showAccount={d.calendars.length > 1} />
              </div>
            )
          ) : d.items.length > 0 && <Empty>{t('today.plan.empty')}</Empty>}
          {over.length > 0 && (
            <div className="pad planover">
              <p className="overhead"><strong>{t('today.plan.over')}</strong> <span className="m">{t('today.plan.overNote')}</span></p>
              <ul className="over">
                {over.slice(0, OVER).map((i) => <li key={i.key}><span>{titleOf(i)}</span><Button type="button" className="btn small" aria-label={`${t('today.do.tomorrow')}: ${titleOf(i)}`} onClick={() => mark(i, 'tomorrow')}>{t('today.do.tomorrow')}</Button></li>)}
              </ul>
              {over.length > OVER && <p className="m">{t('today.cal.more', { count: over.length - OVER })}</p>}
            </div>
          )}
        </>
      )}
      <CalendarFooter d={d} go={go} onManage={onManage} />
      {d.calendars.length > 0 && <Invite go={go} />}
    </Card>
  )
}

const ACT_SHORT = 5

/** Combines "Since you last looked" and "Done today" in one compact, scannable card right below Plan. */
function Activity({ d }: { d: Data }) {
  const defaultTab: 'since' | 'done' = d.phase === 'evening' || (!d.since.changes.length && d.done.length > 0) ? 'done' : 'since'
  const [tab, setTab] = useState<'since' | 'done'>(defaultTab)
  const [all, setAll] = useState(false)
  const changes = d.since.changes
  const done = d.done
  const listCount = tab === 'since' ? changes.length : done.length
  const note = tab === 'since'
    ? t('today.since.note', { time: `${date(new Date(d.since.at * 1000).toLocaleDateString('sv'))} ${clock(d.since.at)}` })
    : d.phase === 'evening' ? t('today.done.carry', { count: d.items.length }) : undefined
  const sinceLabel = changes.length ? `${t('today.since.short')} (${changes.length})` : t('today.since.short')
  const doneLabel = done.length ? `${t('today.done.short')} (${done.length})` : t('today.done.short')
  return (
    <Card
      title={tab === 'since' ? t('today.since.title') : t('today.done.title')}
      note={note}
      actions={
        <Segmented
          label={t('today.activity.tab')}
          value={tab}
          onChange={(v) => { setTab(v); setAll(false) }}
          options={[['since', sinceLabel], ['done', doneLabel]] as const}
        />
      }
    >
      {tab === 'since' ? (
        changes.length ? (
          <ul className="activitylist">
            {(all ? changes : changes.slice(0, ACT_SHORT)).map((c, n) => (
              <li key={n} className="activityrow">
                <Dot s={c.state === 'opened' ? 'danger' : 'ok'} />
                <div className="activitybody">
                  <strong>{attentionTitle(c.code, c.params)}</strong>
                  <span className="m">{c.state === 'recovered' ? t('today.since.recovered', { count: c.minutes }) : t(`today.since.${c.state}`)}</span>
                </div>
                <time className="activitytime">{clock(c.at)}</time>
              </li>
            ))}
          </ul>
        ) : <Empty>{t('today.since.none')}</Empty>
      ) : (
        done.length ? (
          <ul className="activitylist">
            {(all ? done : done.slice(0, ACT_SHORT)).map((x) => (
              <li key={x.key} className="activityrow">
                <Dot s="ok" />
                <div className="activitybody">
                  <strong>{titleOf(x)}</strong>
                  <span className="m">{t(`today.kind.${x.kind}`)}</span>
                </div>
                <time className="activitytime">{clock(x.at)}</time>
                {(x.key.startsWith('mail:') || x.key.startsWith('pr:')) && (
                  <Button type="button" className="btn small" aria-label={`${t('today.do.undo')}: ${titleOf(x)}`} onClick={() => send(`${URL}/marks`, 'POST', { key: x.key, action: 'undo' }, t('today.said.undo'))}>
                    {t('today.do.undo')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ) : <Empty>{t('today.done.none')}</Empty>
      )}
      {listCount > ACT_SHORT && (
        <div className="hint">
          <Button type="button" className="btn small" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? t('today.fewer') : t('today.all', { count: listCount })}
          </Button>
        </div>
      )}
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
  const [openMeeting, setOpenMeeting] = useState<Meeting | null>(null)
  const [manageCalendars, setManageCalendars] = useState(false)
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
          if (calendar) {
            return (
              <Suspense fallback={<Skeleton rows={10} />}>
                <Calendar go={go} today={d.day} planned={planned(d)}>
                  <CalendarFooter d={d} go={go} onManage={() => setManageCalendars(true)} />
                  {d.calendars.length > 0 && <Invite go={go} />}
                </Calendar>
              </Suspense>
            )
          }
          const approval = d.items.find((i) => i.kind === 'approval')
          return (
            <>
              {d.problems.filter((p) => p !== 'calendar').map((p) => <p key={p} className="banner" role="status">{t(`today.problem.${p}`)}</p>)}
              <DayPulse d={d} onOpen={setOpenMeeting} />
              <div className="master today">
                <div className="todaymain">
                  {d.phase === 'evening' && <Activity d={d} />}
                  {approval && <Waiting wanted={approval.key.slice('approval:'.length)} />}
                  <Queue d={d} go={go} card={card} />
                </div>
                <div className="todayside">
                  <Plan d={d} go={go} onOpen={setOpenMeeting} onManage={() => setManageCalendars(true)} />
                  {d.phase !== 'evening' && <Activity d={d} />}
                  <Learned d={d} />
                </div>
              </div>
            </>
          )
        }}
      </Load>
      {carding && d && <BoardChoice item={carding} boards={d.boards} onClose={() => setCarding(null)} />}
      {openMeeting && d && <MeetingDetail m={openMeeting} all={d.events} onClose={() => setOpenMeeting(null)} />}
      {manageCalendars && d && <CalendarsModal accounts={d.calendars} free={d.free} now={d.now} go={go} onClose={() => setManageCalendars(false)} />}
    </>
  )
}
