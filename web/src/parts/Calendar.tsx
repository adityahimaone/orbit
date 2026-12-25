import { type CSSProperties, type ReactNode, useEffect, useState } from 'react'
import { addDays, type CalendarView, midnight, move, range } from '../days'
import { t } from '../i18n'
import { useLive } from '../live'
import type { Calendar as Data, Due, Meeting } from '../today'
import { Button } from '../ui/button'
import { Icon } from '../ui/icons'
import { Card, Empty, Load, Segmented } from '../ui/kit'
import { NavLink } from '../ui/link'
import { clock, type Go, Hours, MeetingDetail, nameOf, type Planned, say } from './Hours'

function useNarrow() {
  const query = '(max-width:800px)'
  const [narrow, set] = useState(() => matchMedia(query).matches)
  useEffect(() => {
    const m = matchMedia(query)
    const change = () => set(m.matches)
    m.addEventListener('change', change)
    return () => m.removeEventListener('change', change)
  }, [])
  return narrow
}

const DueChip = ({ x, go }: { x: Due; go: Go }) => (
  <NavLink className="calchip" to={x.href} go={go} aria-label={`${t(`today.cal.${x.kind}`)}: ${x.title}`}><Icon name={x.kind === 'card' ? 'board' : 'ren'} size={12} /><span>{x.title}</span></NavLink>
)
const EventChip = ({ m, onOpen }: { m: Meeting; onOpen: (m: Meeting) => void }) => (
  <Button type="button" className={`calchip meeting${m.free ? ' free' : ''}`} onClick={() => onOpen(m)}>{!m.allDay && <time>{clock(m.from)}</time>}<span>{nameOf(m)}</span></Button>
)

const on = (d: Data, day: string) => {
  const a = midnight(day), b = a + 86400
  return { meetings: d.events.filter((e) => e.to > a && e.from < b), due: d.due.filter((x) => x.day === day), known: d.calendar.state === 'none' || (a >= d.read.from && b <= d.read.to) }
}

type Show = { d: Data; go: Go; onOpen: (m: Meeting) => void; onDay: (day: string) => void }

function Head({ day, today, onDay }: { day: string; today: string; onDay: (day: string) => void }) {
  return (
    <Button type="button" className="dayhead" aria-current={day === today ? 'date' : undefined} aria-label={say(day, { weekday: 'long', day: 'numeric', month: 'long' })} onClick={() => onDay(day)}>
      <span>{say(day, { weekday: 'short' })}</span><b>{Number(day.slice(8))}</b>
    </Button>
  )
}

function Days({ d, go, onOpen, onDay, planned }: Show & { planned: Planned[] }) {
  const days = Array.from({ length: d.days }, (_, i) => addDays(d.from, i))
  const above = days.map((day) => ({ day, ...on(d, day) })).map((x) => ({ ...x, meetings: x.meetings.filter((m) => m.allDay) }))
  return (
    <div className="calweek" data-days={d.days} style={{ '--cols': d.days } as CSSProperties}>
      {d.days > 1 && <div className="calheads"><i />{days.map((day) => <Head key={day} day={day} today={d.day} onDay={onDay} />)}</div>}
      {above.some((x) => x.meetings.length || x.due.length || !x.known) && (
        <div className="calabove"><i />{above.map((x) => (
          <div key={x.day}>
            {x.meetings.map((m, i) => <EventChip key={i} m={m} onOpen={onOpen} />)}
            {x.due.map((y) => <DueChip key={y.href + y.title} x={y} go={go} />)}
            {!x.known && <span className="m unread">{t('today.cal.unread')}</span>}
          </div>
        ))}</div>
      )}
      <Hours days={days} meetings={d.events} planned={planned} hours={d.hours} now={d.now} go={go} onOpen={onOpen} />
    </div>
  )
}

/** The week on a phone: seven columns would be too narrow to read. */
function Agenda({ d, go, onOpen, onDay }: Show) {
  return (
    <ul className="agenda">
      {Array.from({ length: d.days }, (_, i) => addDays(d.from, i)).map((day) => {
        const x = on(d, day)
        return (
          <li key={day}>
            <Head day={day} today={d.day} onDay={onDay} />
            <div>
              {x.meetings.map((m, i) => <EventChip key={i} m={m} onOpen={onOpen} />)}
              {x.due.map((y) => <DueChip key={y.href + y.title} x={y} go={go} />)}
              {!x.known ? <span className="m">{t('today.cal.unread')}</span> : !x.meetings.length && !x.due.length && <span className="m">{t('today.cal.nothing')}</span>}
            </div>
          </li>
        )
      })}
    </ul>
  )
}

/** Entries of a month cell before the rest folds into a number. */
const CELL = 3

function Month({ d, go, onOpen, onDay, month, narrow }: Show & { month: string; narrow: boolean }) {
  const days = Array.from({ length: d.days }, (_, i) => addDays(d.from, i))
  return (
    <div className="calmonth">
      <div className="calnames" aria-hidden="true">{days.slice(0, 7).map((day) => <span key={day}>{say(day, { weekday: 'short' })}</span>)}</div>
      <ul>
        {days.map((day) => {
          const x = on(d, day)
          const n = x.meetings.length + x.due.length
          const chips: ReactNode[] = [...x.meetings.map((m, i) => <EventChip key={i} m={m} onOpen={onOpen} />), ...x.due.map((y) => <DueChip key={y.href + y.title} x={y} go={go} />)]
          const label = `${say(day, { weekday: 'long', day: 'numeric', month: 'long' })}: ${x.known || n ? t('today.cal.entries', { count: n }) : t('today.cal.unread')}`
          return (
            <li key={day} data-out={day.slice(0, 7) !== month || undefined} data-unread={!x.known || undefined}>
              <Button type="button" className="daynumber" aria-current={day === d.day ? 'date' : undefined} aria-label={label} onClick={() => onDay(day)}>
                <b>{Number(day.slice(8))}</b>
                {narrow && n > 0 && <span className="caldots" aria-hidden="true">{x.meetings.length > 0 && <i className="meeting">{x.meetings.length}</i>}{x.due.length > 0 && <i>{x.due.length}</i>}</span>}
              </Button>
              {!narrow && chips.slice(0, n > CELL ? CELL - 1 : CELL)}
              {!narrow && n > CELL && <Button type="button" className="calmore" onClick={() => onDay(day)}>{t('today.cal.more', { count: n - CELL + 1 })}</Button>}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

const KEY = 'orbit.calendar'
const saved = (narrow: boolean): CalendarView => {
  const v = localStorage.getItem(KEY)
  return v === 'day' || v === 'week' || v === 'month' ? v : narrow ? 'day' : 'week'
}

function heading(view: CalendarView, day: string) {
  if (view === 'day') return say(day, { weekday: 'long', day: 'numeric', month: 'long' })
  if (view === 'month') return say(day, { month: 'long', year: 'numeric' })
  const { from } = range('week', day)
  return `${say(from, { day: 'numeric', month: 'short' })} – ${say(addDays(from, 6), { day: 'numeric', month: 'short', year: 'numeric' })}`
}

export default function Calendar({ go, today, planned, children }: { go: Go; today: string; planned: Planned[]; children: ReactNode }) {
  const narrow = useNarrow()
  const [view, setView] = useState(() => saved(narrow))
  const [day, setDay] = useState(today)
  const [open, setOpen] = useState<Meeting | null>(null)
  const { from, days } = range(view, day)
  const q = useLive<Data>(`/api/m/today/calendar?from=${from}&days=${days}`)
  const choose = (v: CalendarView) => { localStorage.setItem(KEY, v); setView(v) }
  const show = { go, onOpen: setOpen, onDay: (d: string) => { setDay(d); setView('day') } }
  return (
    <Card title={heading(view, day)} className="calendarcard" actions={
      <div className="row caltools">
        <Segmented label={t('today.cal.view')} value={view} onChange={choose} options={[['day', t('today.cal.day')], ['week', t('today.cal.week')], ['month', t('today.cal.month')]] as const} />
        <div className="calnav">
          <Button type="button" className="icon btn" aria-label={t(`today.cal.prev.${view}`)} onClick={() => setDay(move(view, day, -1))}><Icon name="left" size={16} /></Button>
          <Button type="button" className="btn small" onClick={() => setDay(today)}>{t('today.title')}</Button>
          <Button type="button" className="icon btn" aria-label={t(`today.cal.next.${view}`)} onClick={() => setDay(move(view, day, 1))}><Icon name="right" size={16} /></Button>
        </div>
      </div>
    }>
      <Load q={q} rows={10}>
        {(d) => (
          <>
            {view === 'month' ? <Month d={d} {...show} month={day.slice(0, 7)} narrow={narrow} />
              : view === 'week' && narrow ? <Agenda d={d} {...show} />
                : <Days d={d} {...show} planned={planned} />}
            {view === 'day' && !d.events.length && !d.due.length && on(d, day).known && <Empty>{t('today.cal.emptyDay')}</Empty>}
          </>
        )}
      </Load>
      <ul className="callegend"><li className="meeting">{t('today.plan.meeting')}</li>{view !== 'month' && !(view === 'week' && narrow) && <li className="planned">{t('today.plan.title')}</li>}<li><Icon name="board" size={12} />{t('today.cal.card')}</li><li><Icon name="ren" size={12} />{t('today.cal.renewal')}</li></ul>
      {children}
      {open && <MeetingDetail m={open} onClose={() => setOpen(null)} />}
    </Card>
  )
}
