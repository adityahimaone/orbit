import { type CSSProperties } from 'react'
import { dayOf, lanes, midnight, ZONE } from '../days'
import { locale, t } from '../i18n'
import type { Meeting } from '../today'
import { Button } from '../ui/button'
import { Modal } from '../ui/kit'
import { ExtLink, NavLink } from '../ui/link'

/** What the plan puts into the free hours of today. */
export type Planned = { from: number; to: number; title: string; href: string }
type Box = { from: number; to: number; meeting?: Meeting; planned?: Planned }
export type Go = (to: string) => void

export const clock = (at: number) => new Date(at * 1000).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', timeZone: ZONE })
export const say = (day: string, o: Intl.DateTimeFormatOptions) => new Date(`${day}T00:00:00Z`).toLocaleDateString(locale(), { ...o, timeZone: 'UTC' })
export const nameOf = (m: Meeting) => m.title || t('today.plan.meeting')
const times = (m: Meeting) => (m.allDay ? t('today.plan.allDay') : `${clock(m.from)}–${clock(m.to)}`)

/** A box shorter than this many minutes could not hold a line of text. */
const LEAST = 15

/** The hours of one or more days, with meetings filled in and the plan dashed. */
export function Hours({ days, meetings, planned = [], hours, now, go, onOpen }: { days: string[]; meetings: Meeting[]; planned?: Planned[]; hours: [number, number]; now: number; go: Go; onOpen: (m: Meeting) => void }) {
  const boxes = (day: string): Box[] => {
    const a = midnight(day), b = a + 86400
    // One that runs past midnight shows on both days, each with its own part.
    const cut = <T extends { from: number; to: number }>(x: T) => ({ from: Math.max(a, x.from), to: Math.min(b, x.to) })
    return [
      ...meetings.filter((m) => !m.allDay && m.to > a && m.from < b).map((m) => ({ ...cut(m), meeting: m })),
      ...planned.filter((p) => p.to > a && p.from < b).map((p) => ({ ...cut(p), planned: p })),
    ]
  }
  const all = days.map((day) => ({ day, list: boxes(day) }))
  const hour = (at: number, day: string) => (at - midnight(day)) / 3600
  const first = Math.max(0, Math.floor(Math.min(hours[0], ...all.flatMap((d) => d.list.map((x) => hour(x.from, d.day))))))
  const last = Math.min(24, Math.ceil(Math.max(hours[1], ...all.flatMap((d) => d.list.map((x) => hour(x.to, d.day))))))
  const top = (at: number, day: string) => `calc(${hour(at, day) - first} * var(--hour))`
  return (
    <div className="hours" style={{ '--n': last - first, '--cols': days.length } as CSSProperties}>
      <div className="gutter" aria-hidden="true">{Array.from({ length: last - first }, (_, i) => <span key={i}>{String(first + i).padStart(2, '0')}</span>)}</div>
      {all.map(({ day, list }) => (
        <ol key={day} aria-label={say(day, { weekday: 'long', day: 'numeric', month: 'long' })}>
          {lanes(list, LEAST * 60).map(({ item: x, lane, of }, i) => {
            const style = { top: top(x.from, day), height: `calc(${Math.max(LEAST / 60, (x.to - x.from) / 3600)} * var(--hour) - 2px)`, left: `${(lane / of) * 100}%`, width: `calc(${100 / of}% - 2px)` }
            const size = x.to - x.from < 45 * 60 ? 'short' : undefined
            const text = <><strong>{x.meeting ? nameOf(x.meeting) : x.planned!.title}</strong><span>{clock(x.from)}–{clock(x.to)}</span></>
            return (
              <li key={i} style={style} data-size={size} aria-current={x.from <= now && now < x.to ? 'time' : undefined}>
                {x.meeting ? <Button type="button" className={`slot${x.meeting.free ? ' free' : ''}`} onClick={() => onOpen(x.meeting!)}>{text}</Button>
                  : x.planned!.href.startsWith('http') ? <ExtLink className="slot planned" href={x.planned!.href}>{text}</ExtLink>
                    : <NavLink className="slot planned" to={x.planned!.href} go={go}>{text}</NavLink>}
              </li>
            )
          })}
          {dayOf(now) === day && hour(now, day) >= first && hour(now, day) <= last && <li className="nowline" aria-hidden="true" style={{ top: top(now, day) }} />}
        </ol>
      ))}
    </div>
  )
}

export function MeetingDetail({ m, onClose }: { m: Meeting; onClose: () => void }) {
  return (
    <Modal title={nameOf(m)} onClose={onClose}>
      <p>{say(dayOf(m.from), { weekday: 'long', day: 'numeric', month: 'long' })}, {times(m)}</p>
      {m.where && <p className="m">{m.where}</p>}
      {m.free && <p className="m">{t('today.cal.free')}</p>}
      <div className="row end">
        {m.link && <ExtLink className="btn" href={m.link}>{t('today.cal.google')}</ExtLink>}
        {m.join && <ExtLink className="primary todayopen" href={m.join}>{t('today.cal.join')}</ExtLink>}
        {!m.link && !m.join && <Button type="button" className="btn" onClick={onClose}>{t('today.cal.close')}</Button>}
      </div>
    </Modal>
  )
}
